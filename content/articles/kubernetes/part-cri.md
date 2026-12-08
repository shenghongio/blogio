---
title: "从RunPodSandbox到CNI ADD：深入 containerd 网络初始化源码，实现 CNI插件并复现Sandbox创建失败"
date: 2026-11-09
tcf: "Kubernetes"
cover:
  image: "images/Gemini_Generated_Image_bh76vebh76vebh76.jpeg"
---

> 在云原生运维与 Kubernetes 底层开发中，容器运行时接口（Container Runtime Interface，简称 CRI）是连接**节点组件 kubelet** 与底层容器运行时（如 containerd、CRI-O）的核心桥梁。当线上出现大量 Pod 卡在 ContainerCreating 时，问题的根因往往就藏在这条 gRPC 调用链路的某个环节里；而 `PLEG is not healthy` 属于另一类 kubelet 健康告警，通常意味着容器状态同步（relist）超过 3 分钟未完成，需要与 sandbox 创建失败区分排查。

## 概述 

从 kubelet 发起 RunPodSandbox，一直追踪到 containerd 执行 CNI ADD，然后亲手制造一次 CNI 初始化失败，最后通过日志和 Go 探针还原故障原因。

### 为什么需要深入理解 CRI？

日常 Kubernetes 运维中，我们经常执行：

```bash
kubectl get pods -A
kubectl describe pod <pod-name> -n <namespace>
kubectl logs <pod-name> -n <namespace>
kubectl get nodes
```

这些命令解决的是 Kubernetes API 层的问题。但当生产环境出现下面这些故障时，仅仅依赖 Kubernetes API 往往是不够的，比如下面这些场景：

+ Pod 长时间停留在 ContainerCreating。
+ Pod Sandbox 创建失败。
+ 容器已经创建，但是无法启动。
+ 节点显示 NotReady。
+ kubelet 无法连接 containerd。
+ 镜像已经存在，但容器创建仍然失败。
+ Pod 网络初始化失败，CNI 返回错误。
+ 容器状态与 Kubernetes API 中记录的状态不一致。

但是这些问题有一个共同特点：**故障可能发生在节点组件 kubelet 与节点上的容器运行时之间。**这就涉及 Kubernetes 的一个核心接口：CRI（Container Runtime Interface）。
CRI 是 Kubernetes 定义的容器运行时接口，采用 Protocol Buffers 和 gRPC，使 kubelet 可以通过统一协议与不同的容器运行时通信。

**它解决的核心问题是：**
kubelet 不需要知道底层容器是如何创建的，只需要知道如何调用标准化的 RuntimeService 和 ImageService 接口。
本文从协议与源码脉络出发，结合本地 kind 沙盒与 Go 语言实战 Demo，带你打通“看懂协议 → 动手验证 → 源码定位 → SRE 面试与排障”的完整学习闭环。

### 完整的 CRI 架构

CRI 将节点组件 kubelet 与节点上的容器运行时解耦。下图从 Pod 调度开始，展示 kubelet 如何通过 CRI 管理沙箱、容器和镜像，以及运行时如何连接 OCI runtime、镜像仓库与 CNI 插件：

```mermaid
flowchart TB
    subgraph ControlPlane["Kubernetes 控制平面"]
        direction LR
        Scheduler["kube-scheduler"]
        Controller["kube-controller-manager"]
        APIServer["kube-apiserver"]
        Etcd["etcd"]
        APIServer <--> Etcd
    end

    subgraph WorkerNode["工作节点"]
        direction TB
        subgraph Clients["CRI 客户端"]
            direction LR
            Kubelet["kubelet<br/>Pod 生命周期协调"]
            Crictl["crictl<br/>节点诊断"]
        end

        Endpoint["CRI endpoint<br/>Unix Domain Socket + gRPC"]

        subgraph CRIServices["CRI API 服务"]
            direction LR
            RuntimeService["RuntimeService<br/>PodSandbox 与容器生命周期"]
            ImageService["ImageService<br/>镜像拉取与查询"]
            Proto["Protocol Buffers<br/>服务定义与消息类型"]
        end

        subgraph RuntimeImplementation["CRI 实现（二选一）"]
            direction TB
            CRIImpl["containerd CRI 插件 或 CRI-O"]
            RuntimeManager["运行时管理"]
            Shim["containerd-shim 或 conmon"]
            OCIRuntime["OCI runtime<br/>runc 或 crun"]
            Pause["Pod sandbox<br/>pause 容器与共享命名空间"]
            PodNetNS["Pod 网络命名空间<br/>containerd 创建并交给 CNI 配置"]
            AppContainers["业务容器"]
            ImageStore["镜像内容与 snapshot 存储"]
            CRIImpl --> RuntimeManager --> Shim --> OCIRuntime
            OCIRuntime --> Pause
            OCIRuntime --> AppContainers
            Pause -.->|共享 Pod 命名空间| AppContainers
        end

        CNI["CNI 网络插件"]
    end

    Registry["OCI 镜像仓库"]

    Scheduler -->|调度 Pod| APIServer
    Controller -->|协调资源| APIServer
    APIServer -->|Pod spec| Kubelet
    Kubelet -->|状态更新| APIServer
    Kubelet -->|gRPC over UDS| Endpoint
    Crictl -->|gRPC over UDS| Endpoint
    Endpoint --> RuntimeService
    Endpoint --> ImageService
    RuntimeService --> CRIImpl
    ImageService --> CRIImpl
    RuntimeService -.->|接口由 Protocol Buffers 定义| Proto
    ImageService -.->|接口由 Protocol Buffers 定义| Proto
    ImageService -->|PullImage 请求| Registry
    Registry -->|镜像层| ImageStore
    ImageService -->|查询与管理镜像| ImageStore
    ImageStore -->|准备容器 rootfs| RuntimeManager
    RuntimeManager -->|非 hostNetwork：创建 sandbox 前调用| CNI
    CNI -->|配置 NetNS 的接口 / IP / 路由| PodNetNS
    PodNetNS -.->|CreateSandbox 后由 pause 容器共享| Pause
    RuntimeService -.->|容器状态与事件| Kubelet

    classDef control fill:#ffffff,stroke:#b8bec8,stroke-width:1.5px,color:#1f2937
    classDef api fill:#eef6ff,stroke:#1685ff,stroke-width:2px,color:#1f2937
    classDef component fill:#ffffff,stroke:#b8bec8,stroke-width:1.5px,color:#1f2937
    classDef external fill:#f8fafc,stroke:#b8bec8,stroke-width:1.5px,color:#1f2937
    class Scheduler,Controller,APIServer,Etcd control
    class RuntimeService,ImageService,Proto api
    class Kubelet,Crictl,Endpoint,CRIImpl,RuntimeManager,Shim,OCIRuntime,Pause,AppContainers,ImageStore component
    class Registry external
    class CNI component
    style ControlPlane fill:#f2f5ff,stroke:#d9dce5
    style WorkerNode fill:#f2f5ff,stroke:#d9dce5
    style Clients fill:#f2f5ff,stroke:#d9dce5
    style CRIServices fill:#f2f5ff,stroke:#d9dce5
    style RuntimeImplementation fill:#f2f5ff,stroke:#d9dce5
    linkStyle default stroke:#6b7280,stroke-width:1.5px
```

<p align="center">图 1：从控制面调度到节点容器运行的完整 CRI 架构</p>

调用链可概括为：kubelet 从 API Server 获取 Pod 配置，通过本机 Unix Socket 向 CRI 服务发送 gRPC 请求；运行时实现先创建 Pod 网络命名空间并调用 CNI 配置网络，再通过 OCI runtime 创建 pause 容器与业务容器。镜像则由 ImageService 从镜像仓库拉取并交给运行时存储。

**特别注意**
CRI 不是 containerd，也不是 runc。CRI 是接口协议，containerd 是容器运行时的一个实现，runc 是 OCI Runtime 的一种实现。
CRI 由两部分服务组成:
+  RuntimeService： 负责 Pod Sandbox 和容器生命周期。
   常见 RPC：
   ```text
   Version
   RunPodSandbox
   StopPodSandbox
   RemovePodSandbox
   CreateContainer
   StartContainer
   StopContainer
   RemoveContainer
   ListPodSandbox
   PodSandboxStatus
   ListContainers
   ContainerStatus
   Exec
   ExecSync
   Attach
   PortForward
   ContainerStats
   ListContainerStats
   ```

+ ImageService: 负责镜像生命周期。常见接口包括：
   ```text
   ListImages
   ImageStatus
   PullImage
   RemoveImage
   ImageFsInfo
   ```
> 一个 Kubernetes Pod 并不只是一个容器。它通常对应一个 Pod Sandbox，以及一个或多个应用容器。


## 深入containerd网络初始化源码

基于 containerd v2.3.3 标签，追踪 RunPodSandbox 到 setupPodNetwork 的完整链路

### RunPodSandbox到setupPodNetwork

在开始之前先回答一个问题：**当 kubelet 请求 containerd 创建 Pod Sandbox 时，containerd 是如何创建网络命名空间，并最终调用 CNI 完成网络初始化的**？

> 为了让引用可复核，下面以 containerd **v2.3.3 标签**（提交 `aad11006`，2026-07-09）为准：`RunPodSandbox` 位于该文件的 [L54](https://github.com/containerd/containerd/blob/v2.3.3/internal/cri/server/sandbox_run.go#L54)，`setupPodNetwork` 位于 [L449](https://github.com/containerd/containerd/blob/v2.3.3/internal/cri/server/sandbox_run.go#L449)。后续 main 分支提交的行号会变化（例如 `10d53ade` 中 `setupPodNetwork` 在 L489），因此正文不再使用 commit 级锚点。

1. 从CRI请求入口开始
kubernetes 创建 Pod 时，kubelet 会通过 `CRI RuntimeService` 请求容器运行时创建 Pod Sandbox。

+ 对应的CRI接口为:

```protobuf
service RuntimeService {
    rpc RunPodSandbox(RunPodSandboxRequest)
        returns (RunPodSandboxResponse) {}
}
```

+ 对应到containerd中
```go
func (c *criService) RunPodSandbox(ctx context.Context, r *runtime.RunPodSandboxRequest) (_ *runtime.RunPodSandboxResponse, retErr error) {
    // ...
}
```
这个函数是整个 Sandbox 创建的入口。从函数参数签名可以看出，它接收包含 Pod Sandbox 配置信息的 `RunPodSandboxRequest`，并返回 `RunPodSandboxResponse`。成功时返回 `return &runtime.RunPodSandboxResponse{PodSandboxId: id}`，其中包含 Sandbox ID。
该函数首先从请求中取出 Sandbox 配置信息 `r.GetConfig()`，随后生成 Sandbox ID。

```go
 // Generate unique id and name for the sandbox and reserve the name.
	id := util.GenerateID()
	metadata := config.GetMetadata()
	if metadata == nil {
		return nil, errors.New("sandbox config must include metadata")
	}
	name := makeSandboxName(metadata)
```

这段可以看出 containerd 不是使用 pod 名称作为 id，会随机生成一个 GenerateID。接下来会预留 Sandbox 名称，并创建对应的 lease 和内部的 metadata。id 和 name 会写入 tracing 属性与日志；接着 `sandboxNameIndex.Reserve(name, id)` 用名称预留索引，避免并发请求启动同名 sandbox。

在完成 ID 生成与名称预留之后，containerd 还会处理 security context、runtime handler 选择等配置，然后进入下一个关键判断：是否为 hostNetwork 模式。

2. HostNetwork判断
   
这里有一个关键点 `if !hostNetwork(config)`，这段判断的重点是：是否为 Pod Sandbox 创建独立的网络命名空间，而不是决定要不要创建 Sandbox。对应 containerd 源码中的关键分支如下：

```go
if !hostNetwork(config) {
    // 创建独立的网络命名空间
    sandbox.NetNS, err = netns.NewNetNS(netnsOpts...)
    if err != nil {
        return nil, fmt.Errorf("create network namespace for sandbox %q: %w", id, err)
    }
    sandbox.NetNSPath = sandbox.NetNS.GetPath()
}
```

可以把逻辑理解成：
```text
if !hostNetwork(config) {
    // 为 Pod 创建独立网络命名空间（netns.NewNetNS）
    // 在该命名空间中调用 setupPodNetwork，通常由 CNI 配置网络
}
```

+ `hostNetwork(config) == false`：Pod 使用自己的网络命名空间。containerd 在这条流程中创建并记录 NetNS，然后调用 setupPodNetwork 配置 Pod 网络。
+ `hostNetwork(config) == true`：Pod 使用宿主机的网络命名空间，不创建独立 NetNS，因此这段流程中的 setupPodNetwork 也会跳过。Pod 仍会被创建，只是共享节点的网络环境。

所以，“NetNS 不会通过这里初始化”更准确地说，是不会在这里创建并记录一个独立的 Pod NetNS；不是说 Pod 没有网络命名空间——它使用的是宿主机的网络命名空间。hostNetwork 也不代表网络被关闭，而是 Pod 与宿主机共享网络接口和 IP 等网络资源。

> [!IMPORTANT] 
> 如果 Pod 未启用 hostNetwork，containerd 会为 Sandbox 创建独立的网络命名空间，并继续执行 `setupPodNetwork`。在运行时配置了 CNI 的情况下，这一步会触发 CNI ADD。因此，排查 CNI ADD 是否执行时，应先确认 Pod 是否启用了 hostNetwork，再检查后续网络配置流程。

3. 创建Network Namespace
   
上一步中 `netns.NewNetNS(...)` 已经完成了网络命名空间的创建，`sandbox.NetNS` 是 containerd 对该网络命名空间的封装对象。这里调用 `GetPath()` 只是读取该对象保存的命名空间路径，并记录到 `sandbox.NetNSPath`，供后续网络配置和 Sandbox 创建流程使用：

```go
sandbox.NetNSPath = sandbox.NetNS.GetPath()
```
运行时中可能看到类似 /var/run/netns/cni-... 的路径。该路径指向 Linux 网络命名空间；具体目录取决于 containerd 配置。  

需要区分两个概念：  
+ Network Namespace：Linux 内核提供的网络隔离机制。  
+ CNI：定义容器网络配置与生命周期操作的规范；containerd 可调用符合该规范的插件，为指定的网络命名空间配置接口、IP 和路由等。

创建 Network Namespace 并不意味着 Pod 网络已经配置完成。此时只是准备好了网络隔离环境，后续还需要 CNI 插件完成接口、IP 和路由等配置。

需要特别说明的是 containerd 的执行顺序：**先创建 NetNS 并通过 CNI 配置网络，再创建 pause 容器**。也就是说，pause 容器启动时网络命名空间已经就绪，它只需加入（setns）该 NetNS 即可，而不是反过来先创建 pause 容器再配网络。理解这个先后关系对后续排查网络初始化失败至关重要。

4. setupPodNetwork：真正进入 CNI 初始化
完成上面的 Network Namespace 创建后，containerd 会执行一系列 metadata 保存和清理注册逻辑，然后调用 `c.setupPodNetwork(ctx, &sandbox)`。需要注意的是，containerd 在调用 setupPodNetwork 之前就已经注册了失败清理逻辑。

`setupPodNetwork` 函数本身的核心逻辑如下（简化后保留关键链路）：

```go
func (c *criService) setupPodNetwork(ctx context.Context, sandbox *sandboxstore.Sandbox) error {
    // ...
    netPlugin := c.getNetPlugin(sandbox.Config)
    // ...
    result, err := netPlugin.Setup(ctx, sandbox.ID, sandbox.NetNSPath, opts...)
    if err != nil {
        return err
    }
    // 检查默认网卡 IP
    // ...
    sandbox.CNIResult = result
    return nil
}
```

可以看到，`setupPodNetwork` 内部通过 `netPlugin.Setup()` 正式进入 CNI 初始化。下面先看 containerd 注册的失败清理逻辑：

{{< collapse summary="function call" >}}
```go
// Define this defer to teardownPodNetwork prior to the setupPodNetwork function call.
// This is because in setupPodNetwork the resource is allocated even if it returns error, unlike other resource
// creation functions.
defer func() {
// Remove the network namespace only if all the resource cleanup is done.
    if retErr != nil && cleanupErr == nil {
		deferCtx, deferCancel := util.DeferContext()
		defer deferCancel()
		// Teardown network if an error is returned.
		if cleanupErr = c.teardownPodNetwork(deferCtx, sandbox); cleanupErr != nil {
			log.G(ctx).WithError(cleanupErr).Errorf("Failed to destroy network for sandbox %q", id)
		    // ignoring failed to destroy networks when we failed to setup networks
			if sandbox.CNIResult == nil {
				cleanupErr = nil
			}
		}
	}
}()
```

⚠️ containerd 在调用 `setupPodNetwork` 之前就注册了 `teardownPodNetwork` 的 defer。源码注释给出的理由是：`setupPodNetwork` 即使返回 error，资源也可能已经分配（"the resource is allocated even if it returns error"）。注意这里的主体是 containerd 的 `setupPodNetwork`，而不是 `CNI ADD` 本身——CNI ADD 只是其中的一步，函数在拿到结果后还会检查默认网卡 IP，那一步失败同样会返回错误。因此不能简单认为「函数返回失败 = 没有网络资源残留」；但反过来也不能断言 CNI ADD 失败一定留下资源。
{{< /collapse >}}

接下来就进入这条源码链最关键的部分：netPlugin.Setup() 之后，go-cni 如何加载网络配置、组织网络调用，并最终执行 CNI 插件的 ADD。
这里有一个需要特别注意的区别：containerd 的 Setup() 和 CNI 配置文件中的 plugins 链不是同一层的并发模型。前者可能并发处理多个网络配置，后者则按照 CNI 配置中的插件顺序执行。把这两层混在一起，很容易误判故障发生的位置。

具体来说：
+ **go-cni 的 Setup() 层**：一个 Pod 可能对应多个 CNI 网络配置（NetworkConfig），go-cni 在 `attachNetworks` 中遍历这些配置时，理论上每个配置是独立调用。这一层关注的是"有哪些网络配置需要应用到这个 NetNS"。
+ **CNI 配置文件中的 plugins 链**：在单个网络配置内部，CNI 规范要求按 `plugins` 数组顺序依次执行（如先调 bridge 再调 portmap），前一个插件的输出作为后一个插件的输入。这一层关注的是"单个网络配置内部的多插件协作"。

排障时如果看到某个插件失败，需要先判断它属于哪一层：是 go-cni 遍历到的某个网络配置整体失败，还是 plugins 链中某个特定插件执行失败。



### 深入 go-cni 从 Setup 到 CNI ADD
上面我们说到了 containerd 为 `setupPodNetwork` 预注册 `teardownPodNetwork` 的地方，要理解「失败时可能已经分配到资源」，就必须看清 `Setup` 这层具体做了什么。
先说一下一个容易混淆的点:
**go-cni 不是 CNI 插件，也不是 CNI 规范本身**。它是 containerd 引入的一层 Go 封装（`github.com/containerd/go-cni`，对应 `cni.CNI` 接口），负责把 CRI 侧的沙箱 ID、NetNS 路径，以及 annotations、portmap、DNS 等能力参数翻译成 CNI 的运行时配置；真正的插件仍是可执行文件，默认从 `/opt/cni/bin` 查找，网络配置来自 `/etc/cni/net.d`

| 项目                    | 负责的事情                         |
| ----------------------- | ---------------------------------- |
| containerd/go-cni       | 管理网络配置、组织网络初始化和清理 |
| containernetworking/cni | 解析 CNI 配置、调用具体插件二进制  |

其调用链如下图所示：

```mermaid
flowchart LR
    A["setupPodNetwork<br/><small>containerd CRI</small>"] --> B["netPlugin.Setup(id, path, opts...)<br/><small>containerd → go-cni</small>"]
    B --> C["newNamespace + attachNetworks<br/><small>go-cni</small>"]
    C --> D["AddNetworkList / addNetwork<br/><small>libcni</small>"]
    D --> E["ExecPluginWithResult(..., c.args('ADD', rt))<br/><small>libcni</small>"]
    E --> F["插件进程收到 CNI_COMMAND=ADD<br/><small>/opt/cni/bin/*</small>"]

    classDef containerd fill:#eef6ff,stroke:#1685ff,stroke-width:2px,color:#1f2937
    classDef gocni fill:#eef6ff,stroke:#1685ff,stroke-width:2px,color:#1f2937
    classDef libcni fill:#fffbeb,stroke:#d97706,stroke-width:2px,color:#1f2937
    classDef plugin fill:#f0fdf4,stroke:#16a34a,stroke-width:2px,color:#1f2937
    class A containerd
    class B,C gocni
    class D,E libcni
    class F plugin
    linkStyle default stroke:#6b7280,stroke-width:1.5px
```

<p align="center">图 2：从 setupPodNetwork 到 CNI 插件进程的调用链</p>

先来看看 containerd 传进来了什么，再看 `go-cni` 如何组装 `RuntimeConf`，最后给到插件进程拿到的环境变量与 stdin 配置。

#### containerd 传入了什么

回到 `setupPodNetwork` 的调用点，containerd 传给 `netPlugin.Setup()` 的只有三个有效参数：

```go
result, err := netPlugin.Setup(ctx, sandbox.ID, sandbox.NetNSPath, opts...)
```

| 参数   | 值                  | 含义                                            |
| ------ | ------------------- | ----------------------------------------------- |
| `id`   | `sandbox.ID`        | 前面 `util.GenerateID()` 生成的 Sandbox ID      |
| `path` | `sandbox.NetNSPath` | 网络命名空间路径，如 `/var/run/netns/cni-xxxx`  |
| `opts` | `opts...`           | `NamespaceOpts`，携带 labels 和 capability args |

其中 `opts` 是 containerd 在调用前组装的，典型内容包括：

```go
opts := []gocni.NamespaceOpts{
    gocni.WithLabels(map[string]string{
        "K8S_POD_NAMESPACE":          config.GetMetadata().Namespace,
        "K8S_POD_NAME":               config.GetMetadata().Name,
        "K8S_POD_INFRA_CONTAINER_ID": id,
        "IgnoreUnknown":              "1",
    }),
    gocni.WithCapabilities(map[string]interface{}{
        "portMappings": portMappings,
    }),
}
```

可以看到，containerd 只负责"谁要上网、在哪上网、有什么特殊需求"，至于怎么调插件、传什么参数，全部交给 go-cni。

#### go-cni 如何组装 RuntimeConf

进入 go-cni 的 `Setup()` 后，`RuntimeConf` 的组装分为四步，

**1. NamespaceOpts 是一个闭包，Setup 逐个执行写入 Namespace**

containerd 传入的 `Opts` 不是配置数据，而是一组函数，每个`NamespaceOpts`都是 `func(*Namespace)error`,`Setup` 里通过`o(ns)`执行，把数据写进`Namespace`的字段

```go
// Args
func WithLabels(labels map[string]string) NamespaceOpts {
	return func(c *Namespace) error {
		for k, v := range labels {
			c.args[k] = v
		}
		return nil
	}
}
// WithCapabilityPortMap adds support for port mappings
func WithCapabilityPortMap(portMapping []PortMapping) NamespaceOpts {
	return func(c *Namespace) error {
		c.capabilityArgs["portMappings"] = portMapping
		return nil
	}
}
```
也就是说,"组装"动作并不发生在containterd调用`Setup()`之前，而是发生在`Setup()`内部，containterd只负责决定哪些opts,go-cni负责执行他们.

**2. newNamespace 初始化 Namespace**
```go
func newNamespace(id, path string, opts ...NamespaceOpts) (*Namespace, error) {
	ns := &Namespace{
		id:             id,
		path:           path,
		capabilityArgs: make(map[string]interface{}),
		args:           make(map[string]string),
	}
	for _, o := range opts {
		if err := o(ns); err != nil {
			return nil, err
		}
	}
	return ns, nil
}
```
⚠️ 这里只是把数据收拢到 `Namespace`,此时还没有 `RuntimeConf`,`Namespace`是go-cni自己的中间结构，go-cni用它隔离containerd的参数和libcni的接口。

**3. attachNetworks 并发 Attach,ifName 按索引生成**

`attachNetworks`为每一个网络配置起一个 goroutine,结果按照index回填到切片中，保证顺序与配置顺序一致:
```go
func (c *libcni) attachNetworks(ctx context.Context, ns *Namespace) ([]*types100.Result, error) {
	var wg sync.WaitGroup
	var firstError error
	results := make([]*types100.Result, len(c.Networks()))
	rc := make(chan asynchAttachResult)

	for i, network := range c.Networks() {
		wg.Add(1)
		go asynchAttach(ctx, i, network, ns, &wg, rc)
	}

	for range c.Networks() {
		rs := <-rc
		if rs.err != nil && firstError == nil {
			firstError = rs.err
		}
		results[rs.index] = rs.res
	}
	wg.Wait()

	return results, firstError
}
```
这里的`ifNAme`不是写死的`etho`,他在`Load()`加载网络配置时就由`getIfName(prefix,i)`生成：
```go
func getIfName(prefix string, i int) string {
	return fmt.Sprintf("%s%d", prefix, i)
}
```
 `prefix` 默认是 `eth`，索引从 0 开始，所以第一个网络拿 `eth0`，第二个拿 `eth1`，依此类推。`Network` 结构体把 `ifName` 存下来，`Attach` 时直接传给 `ns.config(n.ifName)`：
```go
func (n *Network) Attach(ctx context.Context, ns *Namespace) (*types100.Result, error) {
	r, err := n.cni.AddNetworkList(ctx, n.config, ns.config(n.ifName))
	if err != nil {
		return nil, err
	}
	return types100.NewResultFromResult(r)
}
```

**4. ns.config() 生成 RuntimeConf**
`ns.Config()` 是最后一步翻译，吧`Namespace`字段映射到libcni到`RuntimeConf`
```go
func (ns *Namespace) config(ifName string) *cnilibrary.RuntimeConf {
	c := &cnilibrary.RuntimeConf{
		ContainerID: ns.id,
		NetNS:       ns.path,
		IfName:      ifName,
	}
	for k, v := range ns.args {
		c.Args = append(c.Args, [2]string{k, v})
	}
	c.CapabilityArgs = ns.capabilityArgs
	return c
}
```
libcni的`RuntimeConf`定义如下,
```go
// A RuntimeConf holds the arguments to one invocation of a CNI plugin
// excepting the network configuration, with the nested exception that
// the `runtimeConfig` from the network configuration is included
// here.
type RuntimeConf struct {
	ContainerID string
	NetNS       string
	IfName      string
	Args        [][2]string
	// A dictionary of capability-specific data passed by the runtime
	// to plugins as top-level keys in the 'runtimeConfig' dictionary
	// of the plugin's stdin data.  libcni will ensure that only keys
	// in this map which match the capabilities of the plugin are passed
	// to the plugin
	CapabilityArgs map[string]interface{}

	// DEPRECATED. Will be removed in a future release.
	CacheDir string
}
```
值得注意两个细节：
+ `Args`是`[][2]string`（键值对的切片）,由`ns.args`这个**map** 遍历生成，map遍历顺序是随机的，所以最终`CNI_ARGS`里key的排列顺序不固定，排查日志时不要依赖顺序。
+ `CapabilityArgs` 在这里只是**原样透传**，不做过滤。真正决定哪些 capability 生效的是 libcni 的 `injectRuntimeConfig`：它按插件配置里声明的 `capabilities` 做匹配，只有双方都有的 key 才会进入stdin 的 `runtimeConfig`。


{{< collapse summary="插件进程拿到的环境变量与 stdin" >}}

`RuntimeConf` 组装完成后，进入 libcni 的 `AddNetworkList`。它会按 plugins 顺序逐个调用 `addNetwork`，最终通过 `ExecPluginWithResult` fork 出插件进程：

```go
func (c *CNIConfig) addNetwork(ctx context.Context, name, cniVersion string,
    net *NetworkConfig, prevResult types.Result, rt *RuntimeConf) (types.Result, error) {

    c.ensureExec()
    pluginPath, err := c.exec.FindInPath(net.Network.Type, c.Path)
    if err != nil {
        return nil, err
    }
    // 注入 prevResult 和 runtimeConfig
    newConf, err := buildOneConfig(name, cniVersion, net, prevResult, rt)
    if err != nil {
        return nil, err
    }
    return invoke.ExecPluginWithResult(ctx, pluginPath, newConf.Bytes, c.args("ADD", rt), c.exec)
}
```

这里有两个关键输出：

**1. 环境变量**——由 `c.args("ADD", rt)` 生成，最终通过 `args.AsEnv()` 转为环境变量：

```go
func (c *CNIConfig) args(action string, rt *RuntimeConf) *invoke.Args {
    return &invoke.Args{
        Command:     action,       // "ADD"
        ContainerID: rt.ContainerID,
        NetNS:       rt.NetNS,
        PluginArgs:  rt.Args,
        IfName:      rt.IfName,
        Path:        strings.Join(c.Path, string(os.PathListSeparator)),
    }
}
```

插件进程最终拿到的环境变量如下：

| 环境变量          | 值示例                                             | 来源                           |
| ----------------- | -------------------------------------------------- | ------------------------------ |
| `CNI_COMMAND`     | `ADD`                                              | `args.Command`                 |
| `CNI_CONTAINERID` | `a1b2c3d4...`                                      | `rt.ContainerID`（Sandbox ID） |
| `CNI_NETNS`       | `/var/run/netns/cni-xxxx`                          | `rt.NetNS`                     |
| `CNI_IFNAME`      | `eth0`                                             | `rt.IfName`                    |
| `CNI_PATH`        | `/opt/cni/bin`                                     | `c.Path`                       |
| `CNI_ARGS`        | `K8S_POD_NAMESPACE=default;K8S_POD_NAME=nginx;...` | `rt.Args` 拼接                 |

**2. stdin**——由 `newConf.Bytes` 提供，即经过 `buildOneConfig` 注入了 `prevResult` 和 `runtimeConfig` 的网络配置 JSON：

```go
// buildOneConfig 会向原始配置注入 prevResult 和 runtimeConfig
func buildOneConfig(name, cniVersion string, orig *NetworkConfig,
    prevResult types.Result, rt *RuntimeConf) (*NetworkConfig, error) {

    inject := map[string]interface{}{
        "name":       name,
        "cniVersion": cniVersion,
    }
    if prevResult != nil {
        inject["prevResult"] = prevResult
    }
    orig, err := InjectConf(orig, inject)
    if err != nil {
        return nil, err
    }
    return injectRuntimeConfig(orig, rt)
}
```

`injectRuntimeConfig` 会根据插件声明的 capabilities，将 `rt.CapabilityArgs` 中匹配的字段注入到 `runtimeConfig` 中：

```go
func injectRuntimeConfig(orig *NetworkConfig, rt *RuntimeConf) (*NetworkConfig, error) {
    rc := make(map[string]interface{})
    for capability, supported := range orig.Network.Capabilities {
        if !supported {
            continue
        }
        if data, ok := rt.CapabilityArgs[capability]; ok {
            rc[capability] = data
        }
    }
    if len(rc) > 0 {
        orig, err = InjectConf(orig, map[string]interface{}{"runtimeConfig": rc})
        if err != nil {
            return nil, err
        }
    }
    return orig, nil
}
```

最终，`RawExec.ExecPlugin` 通过 `exec.CommandContext` fork 出插件进程，把环境变量设入 `c.Env`，把 JSON 配置写入 `c.Stdin`：

```go
func (e RawExec) ExecPlugin(ctx context.Context, pluginPath string,
    stdinData []byte, environ []string) ([]byte, error) {

    stdout := &bytes.Buffer{}
    c := exec.CommandContext(ctx, pluginPath)
    c.Env = environ
    c.Stdin = bytes.NewBuffer(stdinData)
    c.Stdout = stdout
    c.Stderr = e.Stderr
    // ...
    if err := c.Run(); err != nil {
        return nil, pluginErr(err, stdout.Bytes())
    }
    return stdout.Bytes(), nil
}
```

插件进程拿到的 stdin JSON 大致长这样（以 bridge + portmap 为例）：
```json
{
  "cniVersion": "1.0.0",
  "name": "cni-loopback",
  "type": "bridge",
  "bridge": "cni0",
  "isGateway": true,
  "ipMasq": true,
  "prevResult": { "ips": [...], "routes": [...] },
  "runtimeConfig": {
    "portMappings": [
      { "hostPort": 8080, "containerPort": 80, "protocol": "tcp" }
    ]
  }
}
```
{{< /collapse >}}

**三层字段的映射关系**
| containerd（`cniNamespaceOpts`）  | go-cni `Namespace`  | libcni `RuntimeConf`       |
| --------------------------------- | ------------------- | -------------------------- |
| `sandbox.ID`                      | `ns.id`             | `ContainerID`              |
| `sandbox.NetNSPath`               | `ns.path`           | `NetNS`                    |
| `WithLabels(toCNILabels(...))`    | `ns.args`           | `Args`（`[2]string` 切片） |
| `WithCapabilityPortMap(...)` 等   | `ns.capabilityArgs` | `CapabilityArgs`           |
| 网络配置索引 `i`（`Load()` 阶段） | `n.ifName`          | `IfName`                   |

至此，go-cni完成了从containterd参数到`RuntimeConf`到翻译，`RuntimeConf`随后被交给libcni的`AddNetworkList`，进入下一个环节。

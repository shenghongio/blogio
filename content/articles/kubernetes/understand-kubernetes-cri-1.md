---
title: "深入理解 Kubernetes CRI"
date: 2026-11-09
description: "基于 kind 与 Go 的源码追踪、实战探针与 SRE 排障指南"
tcf: "Kubernetes"
cover:
  image: "images/Gemini_Generated_Image_bh76vebh76vebh76.jpeg"
---

> 在云原生运维与 Kubernetes 底层开发中，容器运行时接口（Container Runtime Interface，简称 CRI） 是连接控制面节点代理（kubelet）与底层容器运行时（如 containerd、CRI-O）的核心桥梁。当线上出现大量 Pod 卡在 ContainerCreating、PLEG is not healthy 告警，或是容器状态同步延迟时，问题的根因往往就藏在这条 gRPC 调用链路的某个环节里。

## 为什么需要深入理解 CRI？

日常 Kubernetes 运维中，我们经常执行：
```yaml
kubectl get pods -A
kubectl describe pod <pod-name> -n <namespace>
kubectl logs <pod-name> -n <namespace>
kubectl get nodes
```

这些命令解决的是 Kubernetes API 层的问题。 但当生产环境出现下面这些故障时，仅仅依赖 Kubernetes API 往往是不够的比如下面这些：

+ Pod 长时间停留在 ContainerCreating。
+ Pod Sandbox 创建失败。
+ 容器已经创建，但是无法启动。
+ 节点显示 NotReady。
+ kubelet 无法连接 containerd。
+ 镜像已经存在，但容器创建仍然失败。
+ Pod 网络初始化失败，CNI 返回错误。
+ 容器状态与 Kubernetes API 中记录的状态不一致。

但是这些问题有一个共同到特点就是： **故障可能发生在 Kubernetes 控制面与节点底层容器运行时之间。** 这就涉及 Kubernetes 的一个核心接口：CRI（Container Runtime Interface）。
CRI 是 Kubernetes 定义的容器运行时接口，采用 Protocol Buffers 和 gRPC，使 kubelet 可以通过统一协议与不同的容器运行时通信。

**它解决的核心问题是：**
kubelet 不需要知道底层容器是如何创建的，只需要知道如何调用标准化的 RuntimeService 和 ImageService 接口。
本文从协议与源码脉络出发，结合本地 kind 沙盒与 Go 语言实战 Demo，带你打通“看懂协议 → 动手验证 → 源码定位 → SRE 面试与排障”的完整学习闭环。

## 完整的 CRI 架构

CRI 将 Kubernetes 控制面与节点上的容器运行时解耦。下图从 Pod 调度开始，展示 kubelet 如何通过 CRI 管理沙箱、容器和镜像，以及运行时如何连接 OCI runtime、镜像仓库与 CNI 插件：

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
    RuntimeManager -->|创建 Pod sandbox 时调用| CNI
    CNI -->|配置 Pod 网络| Pause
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

调用链可概括为：kubelet 从 API Server 获取 Pod 配置，通过本机 Unix Socket 向 CRI 服务发送 gRPC 请求；运行时实现调用 OCI runtime 创建容器，并按需请求 CNI 配置网络。镜像则由 ImageService 从镜像仓库拉取并交给运行时存储。

**特别注意**
CRI不是containerd,也不是runc,CRI是接口协议，containerd是容器运行时的一个实现，runc是OCI Runtime的一种实现，
CRI由两部分服务组成:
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

+ ImageService: 负责镜像生命周期。常见有一下：
   ```text
   ListImages
   ImageStatus
   PullImage
   RemoveImage
   ImageFsInfo
   ```
> 一个 Kubernetes Pod 并不只是一个容器。它通常对应一个 Pod Sandbox，以及一个或多个应用容器。

## Pod Sandbox：理解 Kubernetes 容器模型的关键

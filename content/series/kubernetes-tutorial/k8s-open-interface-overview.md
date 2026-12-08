---
title: "概述"
date: 2026-12-01
draft: false
sustain: true
topics:
  - cloud-native
series: kubernetes-tutorial
---

> [Kubernetes 通过标准化的开放接口（CRI、CNI、CSI），把节点侧的容器运行、网络与存储能力从 kubelet 和编排逻辑中解耦；CDI 补充了设备注入这一环节。]

## 核心开放接口概览
Kubernetes 提供了三个核心开放接口（CRI、CNI、CSI）：CRI 标准化 kubelet 与容器运行时之间的沙箱/容器生命周期和镜像管理，CNI 标准化 Pod 网络配置，CSI 标准化存储卷生命周期。它们都由**节点侧组件**调用，控制平面只通过 API 对象表达期望状态。近年来设备注入层面又形成了 CDI 规范，下表总结了各接口的定位与主流实现：

|接口名称|全称|主要功能|作用说明|常见实现|
| -- | -- | -- | -- | -- |
| [CRI](https://kubernetes.io/docs/concepts/containers/cri/) | 容器运行时接口|沙箱与容器生命周期、镜像管理|让 kubelet 无需重编译即可切换容器运行时|containerd、CRI-O、cri-dockerd（Docker Engine 适配器）|
| [CNI](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/network-plugins/) | 容器网络接口 | 网络资源管理 | 统一容器网络配置与管理 | Cilium、Calico、Flannel、Antrea、Kube-OVN|
| [CSI](https://kubernetes.io/zh-cn/docs/concepts/storage/volumes/#csi)|容器存储接口 | 存储资源管理|标准化存储卷生命周期管理|AWS EBS CSI、GCE PD CSI、Azure Disk CSI、Ceph-CSI、Longhorn|
|[CDI](https://github.com/cncf-tags/container-device-interface)|容器设备接口| 设备注入 | 用规范文件描述设备暴露给容器所需的运行时修改|containerd、CRI-O、Podman、Docker（消费）；NVIDIA/Intel 设备插件与 DRA 驱动（生产）|

<p align="center">表 1：Kubernetes 核心开放接口对比</p>


### 容器运行时接口（CRI）
+ 功能：管理 Pod 沙箱与容器的生命周期，以及镜像的拉取与查询
+ 作用：为 kubelet 与容器运行时之间的 gRPC 通信定义稳定契约，使运行时可以独立演进
+ 常见实现：containerd、CRI-O；Docker Engine 需经 cri-dockerd 适配接入

### 容器网络接口（CNI）
+ 功能：提供网络资源管理
+ 作用：统一容器网络配置和管理
+ 常见实现：Cilium、Calico、Flannel、Antrea、Kube-OVN（Weave Net 原 `weaveworks/weave` 仓库已于 2024 年归档，项目现由社区维护）

### 容器存储接口（CSI）
+ 功能：提供存储资源管理
+ 作用：标准化存储卷的生命周期管理
+ 常见实现：各云厂商 CSI 驱动、Ceph-CSI、Longhorn、OpenEBS

### 容器设备接口（CDI）
+ 功能：标准化设备（GPU、FPGA、NIC 等）向容器的注入
+ 作用：厂商只需生成一份 CDI 规范，运行时按设备名读取规范并修改 OCI 容器配置（设备节点、mount、环境变量等）；CDI 只负责「让容器感知设备」，资源管理仍由编排层负责
+ 常见实现：containerd（需启用 `enable_cdi`，规范目录默认 `/etc/cdi`、`/var/run/cdi`）、CRI-O（默认启用）、Podman、Docker（v25 起支持，v28.2 起默认启用）；NVIDIA Container Toolkit、各厂商 DRA 驱动生成规范。参见 [CDI 规范与运行时支持](https://github.com/cncf-tags/container-device-interface)

### 设备插件与动态资源分配（DRA）

CDI 常被并列为「第四个开放接口」，但它作用的层次与 CRI/CNI/CSI 不同：它规范的是**传给容器运行时的设备注入描述**，而不是 kubelet 与某个节点代理之间的控制协议。围绕设备还有两条上层路径，版本和相关能力如下：

+ **Device Plugin**：通过 gRPC 向 kubelet 注册并上报扩展资源（如 `nvidia.com/gpu`），在 `AllocateResponse` 中返回设备访问配置。其中「返回完整限定的 CDI 设备名」由特性门控 `DevicePluginCDIDevices` 控制，v1.28 为 Alpha、v1.29 为 Beta、v1.31 GA。来源：[Kubernetes Device Plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/)、[KEP-4009](https://kep.k8s.io/4009)。
+ **DRA（Dynamic Resource Allocation）**：以 `resource.k8s.io` API 组提供声明式、可协商的设备分配；核心能力（结构化参数）在 v1.34 GA。在结构化参数模型中，DRA 驱动的节点插件返回 CDI 设备 ID，kubelet 经 CRI 将其传给容器运行时，由运行时按 CDI 规范完成注入。因此 CDI 是 DRA 在运行时侧的落地机制，但 DRA 还包含资源声明、调度与分配，不能与 CDI 画等号。来源：[KEP-3063](https://kep.k8s.io/3063)、[KEP-4381](https://kep.k8s.io/4381)、[DRA 文档](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/)。

后两者在「扩展 Kubernetes」与「AI 原生」章节中有详细介绍。

## 插件化架构优势
Kubernetes 的插件化架构设计带来了如下优势：

+ 解耦合：各组件职责明确，便于独立开发和维护。
+ 可扩展：支持多种实现方案，满足不同场景需求。
+ 标准化：统一接口规范，降低集成复杂度。
+ 生态丰富：促进云原生生态系统的繁荣发展。

除了 CRI、CNI、CSI 三大接口，设备与硬件层面还形成了 CDI 规范，以及 Device Plugin、DRA 两条上层路径。三者的层次划分与版本状态见「设备插件与动态资源分配（DRA）」小节；后两者在「扩展 Kubernetes」与「AI 原生」章节中有详细介绍。

## Kubernetes 核心接口协作关系
下图按**调用位置**展示三大接口：控制平面只写入/读取 API 对象；接口调用都发生在节点侧——kubelet 调用 CRI 与 CSI，容器运行时在配置 Pod 网络时调用 CNI：

```mermaid
flowchart TB
    CP["Kubernetes 控制平面<br/>API Server / Scheduler / Controller Manager"]
    API["API 对象<br/>Pod / PersistentVolumeClaim / ResourceClaim"]

    subgraph Node["工作节点"]
        direction TB
        Kubelet["kubelet<br/>节点代理：Pod 生命周期协调"]
        Runtime["容器运行时<br/>containerd / CRI-O"]
        CSIDriver["CSI 驱动<br/>节点插件 + 控制器插件"]

        CRI["CRI<br/>沙箱与容器生命周期、镜像"]
        CNI["CNI<br/>Pod 网络配置"]
        CSI["CSI<br/>存储卷生命周期"]

        Kubelet -->|gRPC over UDS| CRI
        CRI --> Runtime
        Runtime -->|ADD / DEL| CNI
        Kubelet -->|gRPC over UDS| CSI
        CSI --> CSIDriver
    end

    CP -->|写入 / 读取| API
    API -->|Pod spec / 卷声明| Kubelet
    Kubelet -->|状态回写| API

    classDef control fill:#eef6ff,stroke:#1685ff,stroke-width:2px,color:#1f2937
    classDef iface fill:#ffffff,stroke:#b8bec8,stroke-width:1.5px,color:#1f2937
    classDef component fill:#ffffff,stroke:#b8bec8,stroke-width:1.5px,color:#1f2937
    class CP,API control
    class CRI,CNI,CSI iface
    class Kubelet,Runtime,CSIDriver component
    style Node fill:#f2f5ff,stroke:#d9dce5
    linkStyle default stroke:#6b7280,stroke-width:1.5px
```

<p align="center">图 1：开放接口的调用位置：控制平面操作 API 对象，kubelet 与容器运行时调用节点侧接口</p>

## 小结

Kubernetes 通过 CRI、CNI、CSI 三个节点侧接口，把容器运行、网络与存储能力从 kubelet 和编排逻辑中解耦；CDI 补充了设备注入这一环节，Device Plugin 与 DRA 则负责设备资源向集群的声明与分配。区分「谁调用接口」是理解这套架构的关键：控制平面不直接调用 CRI/CNI/CSI，它只维护 API 对象。

## 参考文献

Kubernetes CRI 设计文档 - [kubernetes.io](https://kubernetes.io/docs/concepts/containers/cri/)<br>
Kubernetes CNI 与网络插件 - [kubernetes.io](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/network-plugins/)<br>
Kubernetes CSI 设计文档 - [kubernetes.io](https://kubernetes.io/zh-cn/docs/concepts/storage/volumes/#csi)<br>
Kubernetes Device Plugins - [kubernetes.io](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/)<br>
KEP-4009：Add CDI devices to device plugin API - [kep.k8s.io](https://kep.k8s.io/4009)<br>
KEP-3063：Dynamic Resource Allocation - [kep.k8s.io](https://kep.k8s.io/3063)<br>
KEP-4381：DRA Structured Parameters - [kep.k8s.io](https://kep.k8s.io/4381)<br>
Dynamic Resource Allocation 文档 - [kubernetes.io](https://kubernetes.io/docs/concepts/resource-management/dynamic-resource-allocation/)<br>
Container Device Interface 规范与运行时支持 - [github.com](https://github.com/cncf-tags/container-device-interface)<br>
Weave Net 社区维护说明 - [rajch.github.io](https://rajch.github.io/weave/)<br>

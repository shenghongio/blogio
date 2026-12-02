---
title: "容器网络接口（CNI）"
date: 2026-12-01
draft: false
sustain: true
topics:
  - cloud-native
series: kubernetes-tutorial
---

> [CNI（容器网络接口）为容器网络提供了标准化的接口和插件机制，极大地简化了容器编排平台的网络管理与扩展，是云原生网络生态的基础]

## 概述
容器网络接口（Container Network Interface，CNI） 是 CNCF 旗下的重要项目，提供了一套标准化的容器网络配置规范和库。CNI 专注于容器创建时的网络资源分配和容器删除时的网络资源释放，为容器编排平台提供了统一的网络管理接口。

本节将系统介绍 CNI 的核心组成、架构设计、关键概念、实现细节及其在生态系统中的应用。

## 什么是 CNI？
CNI 由三大核心组成部分构成：

+ 规范：定义容器运行时与网络插件之间的协议，包括网络配置格式、插件执行协议和结果类型。
+ 库：为应用集成 CNI 功能提供实现，主要 Go 语言库为 libcni。
+ 插件：实现 CNI 规范的程序，用于配置容器网络。

CNI 设计只关注网络设置、连接和资源清理，便于实现和与各种容器运行时集成。

```mermaid
flowchart LR
    subgraph Kubernetes["Kubernetes"]
        Kubelet["kubelet"]
    end

    subgraph Node["工作节点"]
        Runtime["CRI 容器运行时<br/>containerd / CRI-O"]
        CNIConfig["CNI 配置<br/>插件与网络参数"]

        subgraph CNI["CNI 插件调用"]
            Plugin["网络插件<br/>bridge / Calico / Cilium"]
            IPAM["IPAM 插件<br/>分配与回收 IP"]
        end

        PodNS["Pod 网络命名空间<br/>eth0 / Pod IP"]
        HostNetwork["宿主机网络<br/>veth / bridge / 路由 / eBPF"]
    end

    Kubelet -->|CRI：创建 Pod Sandbox| Runtime
    CNIConfig -->|网络配置| Runtime
    Runtime -->|创建| PodNS
    Runtime -->|CNI_COMMAND=ADD / DEL<br/>配置、容器 ID、netns| Plugin
    Plugin -->|按需分配或释放地址| IPAM
    IPAM -->|IP 与路由信息| Plugin
    Plugin -->|配置 Pod 接口与网络规则| PodNS
    PodNS <-->|veth 或宿主机设备连接| HostNetwork
    Plugin -->|返回结果或错误| Runtime
    Runtime -->|上报 Pod 状态| Kubelet

    classDef component fill:#ffffff,stroke:#b8bec8,stroke-width:1.5px,color:#1f2937
    classDef api fill:#eef6ff,stroke:#1685ff,stroke-width:2px,color:#1f2937
    class Kubelet,Runtime,IPAM,PodNS,HostNetwork component
    class Plugin,CNIConfig api
    style Kubernetes fill:#f2f5ff,stroke:#d9dce5
    style Node fill:#f2f5ff,stroke:#d9dce5
    style CNI fill:#f8fafc,stroke:#d9dce5
    linkStyle default stroke:#6b7280,stroke-width:1.5px
```

<p align="center">图 1：CNI 高层架构</p>

CNI仓库同时提供规范和辅助代码，方便运行时和插件开发者实现

**关键组件及关系**
下图展示 CNI 仓库中的规范、libcni 库和插件骨架，以及它们与容器运行时和网络插件之间的关系：

```mermaid
flowchart LR
    Runtime["容器运行时<br/>containerd / CRI-O"]

    subgraph Repository["CNI 仓库"]
        direction TB
        LibCNI["libcni 库<br/>pkg/types · libcni/"]
        Spec["CNI 规范<br/>SPEC.md"]
        Skeleton["插件骨架<br/>pkg/skel"]
        LibCNI -->|封装规范调用| Spec
        Skeleton -->|辅助实现| Spec
    end

    Plugin["网络插件<br/>bridge / macvlan ..."]

    Runtime -->|调用| LibCNI
    LibCNI -->|执行| Plugin
    Plugin -->|遵循| Spec
    Plugin -->|基于| Skeleton
    Runtime -.->|可选：直接实现规范| Spec

    classDef component fill:#ffffff,stroke:#b8bec8,stroke-width:1.5px,color:#1f2937
    classDef api fill:#eef6ff,stroke:#1685ff,stroke-width:2px,color:#1f2937
    class Runtime,LibCNI,Skeleton,Plugin component
    class Spec api
    style Repository fill:#f2f5ff,stroke:#d9dce5
    linkStyle default stroke:#6b7280,stroke-width:1.5px
```

<p align="center">图 2：CNI 组件关系</p>


{{< collapse summary="CNI的真实调用链" >}}
```mermaid
flowchart TD
    Kubelet["kubelet"] -->|"RunPodSandbox（CRI）"| Runtime["容器运行时"]
    Runtime -->|"创建 Pod 网络命名空间"| NetNS["Pod netns"]
    Runtime -->|"读取网络配置并执行 ADD"| CNI["CNI 主插件"]
    CNI -->|"按需调用"| IPAM["IPAM 插件"]
    IPAM -->|"返回 IP、网关与路由"| CNI
    CNI -->|"配置接口与网络规则"| NetNS
    CNI -->|"返回 CNI 结果"| Runtime
    Runtime -->|"上报沙箱状态"| Kubelet

    Runtime -.->|"删除沙箱时执行 DEL"| CNI
    CNI -.->|"释放地址与网络资源"| IPAM
```
{{< /collapse >}}


## 关键概念
CNI 的核心概念包括网络配置、操作类型、插件执行流程和插件类型。

## 网络配置
CNI 使用 JSON 格式的网络配置，定义网络参数和插件设置。以下为示例配置：
```json
{
  "cniVersion": "1.1.0",
  "name": "example-network",
  "plugins": [
    {
      "type": "bridge",
      "bridge": "cni0",
      "ipam": {
        "type": "host-local",
        "subnet": "10.22.0.0/16"
      }
    }
  ]
}
```

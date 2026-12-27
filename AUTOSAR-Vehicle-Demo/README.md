# AUTOSAR Vehicle Demo

用于 Local Code Studio AUTOSAR 工作区的混合 CP/AP 示例工程。

## 文件结构

- `arxml/00_DataTypes.arxml`：基础类型、实现类型、应用类型、单位和换算方法。
- `arxml/10_CP_Interfaces.arxml`：Classic Sender/Receiver、Client/Server、Mode Switch 接口。
- `arxml/20_CP_Components.arxml`：Classic Application SWC 及 P/R/PR Port。
- `arxml/30_CP_Composition.arxml`：组件实例与 Assembly Connector。
- `arxml/40_AP_Services.arxml`：Adaptive Service Interface、事件、字段和方法。
- `arxml/50_AP_Applications.arxml`：Adaptive Application SWC 及服务端口。
- `arxml/60_AP_Deployment.arxml`：SOME/IP 服务部署、Executable 和 Process。

用 Local Code Studio 直接打开本目录。AUTOSAR 模式会默认分析全部 ARXML，并显示为 **CP + AP 混合工程**。


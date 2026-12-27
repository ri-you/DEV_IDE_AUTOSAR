<p align="center">
  <img src="src/ui/assets/logo.png" alt="Local Code Studio" width="96">
</p>

# Local Code Studio

[English](README.md) | **简体中文** | [日本語](README_JA.md)

Local Code Studio 是一款面向 macOS、Windows 和 Linux 的 AI 编程桌面应用。内置的 **AUTOSAR 工作区**可以把分散在多个 ARXML 文件中的组件、端口、接口和数据类型关联起来，让你在架构图中查看信号流向、修改配置并检查引用。

## AUTOSAR 配置与跨文件关联

**修改车速接口之前，怎样找出受影响的组件？** 打开 [AUTOSAR Vehicle Demo](AUTOSAR-Vehicle-Demo/)，在项目设置中启用 **AUTOSAR**，进入「AUTOSAR 架构」，保留「全部文件」。示例中的 7 个 ARXML 文件组成一个 Classic Platform（CP）与 Adaptive Platform（AP）混合工程。

从传感器的 `SpeedOut` 端口出发，可以找到两个接收车速的组件。

```text
VehicleSensor_SWC.SpeedOut
  ├── SpeedToController ──► VehicleController_SWC.SpeedIn
  └── SpeedToDashboard  ──► Dashboard_SWC.SpeedDisplayIn
```

这两条[装配连接](AUTOSAR-Vehicle-Demo/arxml/30_CP_Composition.arxml)涉及的[三个端口](AUTOSAR-Vehicle-Demo/arxml/20_CP_Components.arxml)都引用 [`VehicleSpeed_I`](AUTOSAR-Vehicle-Demo/arxml/10_CP_Interfaces.arxml)。接口中的数据元素 `VehicleSpeed` 使用 [`VehicleSpeed_T`](AUTOSAR-Vehicle-Demo/arxml/00_DataTypes.arxml)。如果要改动车速类型，可以沿着这条引用链逐项核对发送端和接收端。

| 任务 | 在工作区中的操作 |
| --- | --- |
| 编辑已有配置 | 点击图中的 SWC、端口或接口，在「元素配置」中修改名称、属性或引用。从工程中已解析的目标中选择引用，点击「保存配置」写回源 ARXML。 |
| 新建配置 | 在「数据字典」中创建组件、P/R/PR 端口、接口和数据类型。新增内容写入 `LocalCodeStudio.autosar.arxml`。 |
| 查看 AP 服务 | 对照[服务接口](AUTOSAR-Vehicle-Demo/arxml/40_AP_Services.arxml)、[应用端口](AUTOSAR-Vehicle-Demo/arxml/50_AP_Applications.arxml)和 [SOME/IP 部署](AUTOSAR-Vehicle-Demo/arxml/60_AP_Deployment.arxml)，查看 `VehicleState_Service` 的事件、字段和方法。 |
| 排查引用错误 | 运行「工程检查」，定位未解析的引用、重复定义、目标类型不匹配和 XML 格式错误，查看对应文件与行号。 |

内置工程检查可独立运行。使用 Vector 或 EB 厂商校验时，需另行安装并授权相应工具，配置可执行文件和工程路径，再手动运行校验。

## AI 编程与开发工具

- **模型与检索** — 连接本地或云端模型，用内置中文向量模型建立本地知识库，按语义检索代码和文档。
- **代码编辑** — 跳转到定义、手动编辑文件，或逐项预览助手建议的差异，再决定是否写入。
- **工具集成** — 在终端中运行项目、查看编译错误，通过 MCP 连接外部工具。
- **界面语言** — 简体中文、繁體中文、English 和日本語。

## 从源码启动

安装 [Node.js](https://nodejs.org/) 22 或更高版本。克隆仓库后，在项目根目录运行以下命令。

```bash
npm ci
npm start
```

启动时会自动构建编辑器。如需使用 AI 助手，在「连接设置」中选择模型服务。

- **本地模型** — 安装 [Ollama](https://ollama.com/) 或 [LM Studio](https://lmstudio.ai/)，下载模型并启动本地服务。
- **云端模型** — 选择 DeepSeek、OpenAI 或 Gemini，输入对应的 API Key。请先确认所选代码和上下文可以发送给服务提供商。不要将密钥、令牌或私有配置提交到仓库。

点击「打开本地项目」，选中源文件并点击「加入上下文」，可以先问助手：

> 这个文件的入口函数在哪里？请按调用顺序解释它读取了哪些数据，先不要修改代码。

## 测试与文档

运行 `npm test` 执行完整测试，或运行 `node --test test/autosar.test.cjs test/autosar-validation.test.cjs` 单独测试 AUTOSAR 解析、编辑和工程检查。

[使用与构建指南](docs/guide.md) · [代码定位与修改策略](docs/coding-assistant-accuracy.md) · [账号接口说明](docs/account-api.md)

## 许可证

Copyright (c) 2026 RI-YOU

本项目的原创代码采用 [MIT 许可证](LICENSE)。复制或分发本软件或其实质性部分时，请保留版权声明和许可声明。第三方依赖、模型及其他第三方资源适用各自的许可证。

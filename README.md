<p align="center">
  <img src="src/ui/assets/logo.png" alt="Local Code Studio" width="96">
</p>

# Local Code Studio

Local Code Studio 是一款面向 macOS、Windows 和 Linux 的 AI 编程桌面应用。你可以打开本地项目，让模型解释代码、定位问题并提出修改，再逐项查看差异，决定哪些改动写入文件。

[使用与构建指南](docs/guide.md) · [代码定位与修改策略](docs/coding-assistant-accuracy.md) · [MIT 许可证](LICENSE)

## 主要功能

- **模型接入** — 用 Ollama 或 LM Studio 运行本地模型，也可以连接 DeepSeek、OpenAI 或 Gemini。
- **代码编辑** — 在编辑器中跳转到定义、手动编辑文件，或预览并应用助手生成的修改。
- **项目检索** — 用内置中文向量模型建立本地知识库，按语义查找相关代码和文档。
- **工具集成** — 在终端中运行项目、查看编译错误，通过 MCP 连接外部工具。
- **多语言界面** — 支持简体中文、繁體中文、English 和日本語。

## 从源码启动

安装 [Node.js](https://nodejs.org/) 22 或更高版本。下载或克隆本仓库后，在项目根目录运行以下命令。

```bash
npm ci
npm start
```

首次启动前会自动构建编辑器。打开应用后，在「连接设置」中选择模型服务。

| 使用方式 | 准备工作 |
| --- | --- |
| 本地模型 | 安装 [Ollama](https://ollama.com/) 或 [LM Studio](https://lmstudio.ai/)，下载模型并启动本地服务 |
| 云端模型 | 选择 DeepSeek、OpenAI 或 Gemini，输入对应平台的 API Key |

## 第一次使用

点击「打开本地项目」，选中一个源文件并点击「加入上下文」。可以先试试这个问题。

> 这个文件的入口函数在哪里？请按调用顺序解释它读取了哪些数据，先不要修改代码。

需要改动时，描述预期行为，在差异预览中核对修改后再应用。

使用云端模型时，请先确认所选代码和上下文可以发送给服务提供商。不要把 API Key、令牌或私有配置提交到仓库。

## 开发与测试

运行 `npm test` 执行自动化测试。桌面验收、各平台依赖和安装包构建步骤见[详细指南](docs/guide.md#测试与打包)。如需接入自己的账户服务，请参阅[账号接口说明](docs/account-api.md)。

## 许可证

Copyright (c) 2026 RI-YOU

本项目的原创代码采用 [MIT License](LICENSE)。复制或分发本软件或其实质性部分时，请保留版权声明和许可声明。第三方依赖、模型及其他第三方资源适用各自的许可证。

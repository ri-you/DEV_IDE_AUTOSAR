<p align="center">
  <img src="src/ui/assets/logo.png" alt="Local Code Studio" width="96">
</p>

# Local Code Studio

**English** | [简体中文](README_CN.md) | [日本語](README_JA.md)

Local Code Studio is an AI coding desktop app for macOS, Windows, and Linux. Its **AUTOSAR workspace** connects components, ports, interfaces, and data types across ARXML files. Use the architecture view to trace signals, edit configuration, and check references.

## AUTOSAR configuration and cross-file references

**Which components would a change to the vehicle speed interface affect?** Open [AUTOSAR Vehicle Demo](AUTOSAR-Vehicle-Demo/), enable **AUTOSAR** in the project settings, and open **AUTOSAR Architecture** with all files selected. The seven ARXML files in the demo form a mixed Classic Platform (CP) and Adaptive Platform (AP) project.

Start at the sensor’s `SpeedOut` port. Two assembly connectors carry the speed signal to the controller and the dashboard.

```text
VehicleSensor_SWC.SpeedOut
  ├── SpeedToController ──► VehicleController_SWC.SpeedIn
  └── SpeedToDashboard  ──► Dashboard_SWC.SpeedDisplayIn
```

All [three ports](AUTOSAR-Vehicle-Demo/arxml/20_CP_Components.arxml) on these [two connectors](AUTOSAR-Vehicle-Demo/arxml/30_CP_Composition.arxml) reference [`VehicleSpeed_I`](AUTOSAR-Vehicle-Demo/arxml/10_CP_Interfaces.arxml). Its `VehicleSpeed` data element uses [`VehicleSpeed_T`](AUTOSAR-Vehicle-Demo/arxml/00_DataTypes.arxml). Follow these references to review the sender and both receivers before changing the data type.

| Task | How to do it |
| --- | --- |
| Edit existing configuration | Select an SWC, port, or interface in the graph. In **Element Configuration**, edit its name or properties, or pick a reference target from the project. Choose **Save Settings** to update the source ARXML. |
| Create configuration | Use the data dictionary to define components, P/R/PR ports, interfaces, and data types. New entries go into `LocalCodeStudio.autosar.arxml`. |
| Explore an AP service | Compare the [service interfaces](AUTOSAR-Vehicle-Demo/arxml/40_AP_Services.arxml), [application ports](AUTOSAR-Vehicle-Demo/arxml/50_AP_Applications.arxml), and [SOME/IP deployment](AUTOSAR-Vehicle-Demo/arxml/60_AP_Deployment.arxml). Inspect the events, fields, and methods of `VehicleState_Service`. |
| Diagnose reference errors | Run **Project Checks** to locate unresolved references, duplicate definitions, incompatible targets, and malformed XML by file and line. |

Built-in checks run independently. Optional Vector or EB validation requires an installed, licensed vendor tool. Configure the executable and project paths, then start vendor validation manually.

## AI coding and development tools

- **Models and search** — Connect a local or cloud model. Build a local knowledge base with the bundled Chinese embedding model to search code and documentation by meaning.
- **Editing** — Jump to definitions, edit files directly, and review suggested changes before applying them.
- **Tools** — Run projects in the terminal, inspect compiler errors, and connect external tools through MCP.
- **Interface languages** — Simplified Chinese, Traditional Chinese, English, and Japanese.

## Run from source

Install [Node.js](https://nodejs.org/) 22 or later. Clone the repository and run these commands from its root directory.

```bash
npm ci
npm start
```

The editor builds automatically on startup. To use the AI assistant, choose a provider in the connection settings.

- **Local models** — Install [Ollama](https://ollama.com/) or [LM Studio](https://lmstudio.ai/), download a model, and start the local service.
- **Cloud models** — Select DeepSeek, OpenAI, or Gemini and enter your API key. Check that you can share the selected code and context with the provider. Keep keys, tokens, and private configuration out of the repository.

Open a local project, select a source file, add it to the context, and try asking the assistant:

> Where is the entry point in this file? Walk me through the data it reads in call order. Leave the code unchanged.

## Tests and documentation

Run `npm test` for the full suite or `node --test test/autosar.test.cjs test/autosar-validation.test.cjs` for AUTOSAR parsing, editing, and validation.

[Usage and build guide](docs/guide.md) · [Code navigation and edits](docs/coding-assistant-accuracy.md) · [Account API](docs/account-api.md) (in Chinese)

## License

Copyright (c) 2026 RI-YOU

Original project code is available under the [MIT License](LICENSE). Include the copyright and permission notices in all copies or substantial portions of the software. Third-party dependencies, models, and other resources retain their respective licenses.

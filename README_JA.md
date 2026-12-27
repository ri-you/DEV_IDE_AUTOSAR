<p align="center">
  <img src="src/ui/assets/logo.png" alt="Local Code Studio" width="96">
</p>

# Local Code Studio

[English](README.md) | [简体中文](README_CN.md) | **日本語**

Local Code Studio は、macOS、Windows、Linux 対応の AI コーディング支援アプリです。**AUTOSAR ワークスペース**では、複数の ARXML ファイルに分かれたコンポーネント、ポート、インターフェース、データ型の参照関係を可視化できます。アーキテクチャ図から信号の流れをたどり、設定を編集して参照の整合性を確認できます。

## AUTOSAR の設定とファイル間の参照関係

**車速インターフェースを変更すると、どのコンポーネントに影響するでしょうか。** [AUTOSAR Vehicle Demo](AUTOSAR-Vehicle-Demo/) を開き、プロジェクト設定で **AUTOSAR** を有効にします。「AUTOSAR アーキテクチャ」を開き、「すべてのファイル」を選択してください。サンプルは 7 つの ARXML ファイルで構成され、Classic Platform（CP）と Adaptive Platform（AP）が混在しています。

センサーの出力ポート `SpeedOut` から接続をたどると、コントローラーとメーターパネルの両方が車速信号を受け取っていることがわかります。

```text
VehicleSensor_SWC.SpeedOut
  ├── SpeedToController ──► VehicleController_SWC.SpeedIn
  └── SpeedToDashboard  ──► Dashboard_SWC.SpeedDisplayIn
```

[2 本のアセンブリコネクタ](AUTOSAR-Vehicle-Demo/arxml/30_CP_Composition.arxml)で結ばれた [3 つのポート](AUTOSAR-Vehicle-Demo/arxml/20_CP_Components.arxml)は、すべて同じインターフェース [`VehicleSpeed_I`](AUTOSAR-Vehicle-Demo/arxml/10_CP_Interfaces.arxml) を参照しています。そのデータ要素 `VehicleSpeed` の型は [`VehicleSpeed_T`](AUTOSAR-Vehicle-Demo/arxml/00_DataTypes.arxml) です。型を変更する前に、この参照関係をたどって送信側と受信側の設定を確認できます。

| 目的 | 操作 |
| --- | --- |
| 既存の設定を編集する | 図の SWC、ポート、インターフェースを選択し、「要素設定」で名前や属性を変更します。参照先は解析済みの候補から選べます。「設定を保存」をクリックすると、元の ARXML に変更が反映されます。 |
| 設定を新規作成する | 「データ辞書」でコンポーネント、P/R/PR ポート、インターフェース、データ型を作成します。追加した定義は `LocalCodeStudio.autosar.arxml` に保存されます。 |
| AP サービスを調べる | [サービスインターフェース](AUTOSAR-Vehicle-Demo/arxml/40_AP_Services.arxml)、[アプリケーションのポート](AUTOSAR-Vehicle-Demo/arxml/50_AP_Applications.arxml)、[SOME/IP のデプロイ設定](AUTOSAR-Vehicle-Demo/arxml/60_AP_Deployment.arxml)を照らし合わせ、`VehicleState_Service` のイベント、フィールド、メソッドを確認します。 |
| 参照エラーを調べる | 「プロジェクトチェック」を実行すると、未解決の参照、定義の重複、参照先の型の不一致、XML の構文エラーをファイル名と行番号から特定できます。 |

組み込みのチェックは単独で実行できます。Vector または EB のツールで検証する場合は、別途ライセンスを取得してツールをインストールし、実行ファイルとプロジェクトのパスを設定してから、手動で検証を開始してください。

## AI コーディング支援と開発ツール

- **モデルと検索** — ローカルモデルやクラウドモデルに接続できます。内蔵の中国語埋め込みモデルでローカルのナレッジベースを構築し、コードや文書を意味に基づいて検索できます。
- **コード編集** — 定義への移動やファイルの直接編集ができます。AI が提案した変更は、差分を確認してから適用できます。
- **ツール連携** — ターミナルでプロジェクトを実行し、コンパイルエラーを確認できます。MCP で外部ツールにも接続できます。
- **表示言語** — 日本語、英語、簡体字中国語、繁体字中国語に対応しています。

## ソースから起動する

[Node.js](https://nodejs.org/) 22 以降をインストールします。リポジトリをクローンし、ルートディレクトリで次のコマンドを実行してください。

```bash
npm ci
npm start
```

起動時にエディターが自動でビルドされます。AI アシスタントを使う場合は、「接続設定」でモデルの接続先を選択します。

- **ローカルモデル** — [Ollama](https://ollama.com/) または [LM Studio](https://lmstudio.ai/) をインストールし、モデルをダウンロードしてローカルサービスを起動します。
- **クラウドモデル** — DeepSeek、OpenAI、Gemini のいずれかを選び、API キーを入力します。選択したコードやコンテキストをサービス提供元に送信してよいか、事前に確認してください。API キー、トークン、非公開の設定はリポジトリにコミットしないでください。

「ローカルプロジェクトを開く」でプロジェクトを開き、ソースファイルを選択して「コンテキストに追加」をクリックします。まずは次のように質問してみてください。

> このファイルのエントリーポイントはどこですか？ 関数の呼び出し順に、どのデータを読み取るか説明してください。コードは変更しないでください。

## テストとドキュメント

すべてのテストを実行するには `npm test` を使います。AUTOSAR の解析、編集、検証だけをテストするには `node --test test/autosar.test.cjs test/autosar-validation.test.cjs` を実行してください。

[使い方とビルド手順](docs/guide.md) · [コードの検索と修正方針](docs/coding-assistant-accuracy.md) · [アカウント API](docs/account-api.md)（いずれも中国語）

## ライセンス

Copyright (c) 2026 RI-YOU

本プロジェクトのオリジナルコードには [MIT ライセンス](LICENSE) が適用されます。本ソフトウェアのすべての複製物または重要な部分に、著作権表示と許諾表示を含めてください。第三者が提供する依存ライブラリ、モデル、その他のリソースには、それぞれのライセンスが適用されます。

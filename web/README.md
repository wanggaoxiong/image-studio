# Image Studio Web

React 工作台。开发说明、模型能力、安全边界和打包命令请查看项目根目录 README.md。

- `src/components/OutputSettings.jsx`：模型感知的输出设置。
- `shared/provider-registry.mjs` & `shared/model-capabilities.mjs`：与桌面 API 共用的声明式模型能力表。
- `server.js`：委托根目录开发 API 入口，不维护第二份后端。
- Vite 默认端口 3100，代理至回环地址 8798；可以通过 `VITE_DEV_API_TARGET` 调整代理目标。

# Azure Container Apps (ACA) 部署说明

本目录提供将同一多架构 OCI 镜像（`ghcr.io/wanggaoxiong/image-studio`）部署至 Azure Container Apps 的标准清单：

1. **三栖同源镜像**：与 Ubuntu VM / Docker Compose 共用同一份 `Dockerfile` 与 `ghcr.io/wanggaoxiong/image-studio:stable` 镜像。
2. **无密托管身份（Managed Identity）**：开启 `SystemAssigned` 身份并赋予 Azure Storage `Storage Blob Data Contributor` 与 Azure OpenAI `Cognitive Services OpenAI User` 角色，设置 `AZURE_USE_MANAGED_IDENTITY=1`。
3. **部署命令**：
   ```bash
   az containerapp up \
     --name image-studio-web \
     --resource-group rg-image-studio \
     --environment env-image-studio \
     --yaml deploy/aca/container-app.yaml
   ```

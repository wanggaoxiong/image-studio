export function buildPlatformScript(targetId, repository = 'wanggaoxiong/image-studio') {
  const repoUrl = `https://github.com/${repository}.git`
  const scripts = {
    'mac-arm64': {
      filename: 'build-image-studio-mac-arm64.sh',
      mimeType: 'text/x-shellscript; charset=utf-8',
      content: `#!/usr/bin/env bash\nset -euo pipefail\nif [[ ! -f package.json ]]; then\n  git clone ${repoUrl} image-studio\n  cd image-studio\nfi\nbash scripts/build-mac.sh --arch arm64\n`,
    },
    'mac-x64': {
      filename: 'build-image-studio-mac-x64.sh',
      mimeType: 'text/x-shellscript; charset=utf-8',
      content: `#!/usr/bin/env bash\nset -euo pipefail\nif [[ ! -f package.json ]]; then\n  git clone ${repoUrl} image-studio\n  cd image-studio\nfi\nbash scripts/build-mac.sh --arch x64\n`,
    },
    'win-x64': {
      filename: 'build-image-studio-win-x64.cmd',
      mimeType: 'text/plain; charset=utf-8',
      content: `@echo off\r\nif not exist package.json (\r\n  git clone ${repoUrl} image-studio || exit /b 1\r\n  cd image-studio || exit /b 1\r\n)\r\ncall .\\scripts\\build-win.cmd -Arch x64\r\n`,
    },
    'win-arm64': {
      filename: 'build-image-studio-win-arm64.cmd',
      mimeType: 'text/plain; charset=utf-8',
      content: `@echo off\r\nif not exist package.json (\r\n  git clone ${repoUrl} image-studio || exit /b 1\r\n  cd image-studio || exit /b 1\r\n)\r\ncall .\\scripts\\build-win.cmd -Arch arm64\r\n`,
    },
    'ubuntu-selfhost': {
      filename: 'deploy-image-studio-ubuntu.sh',
      mimeType: 'text/x-shellscript; charset=utf-8',
      content: `#!/usr/bin/env bash\nset -euo pipefail\nif [[ ! -f docker-compose.yml ]]; then\n  git clone ${repoUrl} image-studio\n  cd image-studio\nfi\nbash deploy/ubuntu-install.sh\n`,
    },
    'aca-cloud': {
      filename: 'deploy-image-studio-aca.sh',
      mimeType: 'text/x-shellscript; charset=utf-8',
      content: `#!/usr/bin/env bash\nset -euo pipefail\naz containerapp up \\\n  --name image-studio-web \\\n  --resource-group "\${ACA_RESOURCE_GROUP:-rg-image-studio}" \\\n  --environment "\${ACA_ENVIRONMENT:-env-image-studio}" \\\n  --yaml deploy/aca/container-app.yaml\n`,
    },
  }
  return scripts[String(targetId || '').trim()] || null
}

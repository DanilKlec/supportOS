# Starts Zammad on Windows (without Elasticsearch, published through a Cloudflare quick tunnel) with Docker Desktop and prints its public https address.
# Run in PowerShell:  powershell -ExecutionPolicy Bypass -File start-local.ps1
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:USERPROFILE 'zammad'

docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker Desktop is not running. Start it and run this script again.' }

if (-not (Test-Path (Join-Path $dir 'docker-compose.yml'))) {
	$zip = Join-Path $env:TEMP 'zammad-docker-compose.zip'
	Invoke-WebRequest 'https://github.com/zammad/zammad-docker-compose/archive/refs/heads/master.zip' -OutFile $zip
	Expand-Archive $zip -DestinationPath $env:TEMP -Force
	Move-Item (Join-Path $env:TEMP 'zammad-docker-compose-master') $dir
	Remove-Item $zip
}
Set-Location $dir
New-Item -ItemType Directory -Force local | Out-Null
@'
---
# Runs Zammad on a personal computer and publishes it through a Cloudflare quick tunnel
# (no Cloudflare account or domain). The tunnel address (*.trycloudflare.com) changes every
# time the tunnel container restarts; update it in SupportOS admin after a restart.
x-trusted-proxies: &trusted-proxies
  RAILS_TRUSTED_PROXIES: cloudflare-tunnel

services:
  cloudflare-tunnel:
    image: cloudflare/cloudflared
    restart: ${RESTART:-always}
    command: tunnel --no-autoupdate --url http://zammad-nginx:8080
    depends_on:
      - zammad-nginx
  zammad-railsserver:
    environment: *trusted-proxies
  zammad-websocket:
    environment: *trusted-proxies
  zammad-nginx:
    environment:
      NGINX_SERVER_SCHEME: https
'@ | Set-Content -Encoding ascii 'local\quick-tunnel.yml'

$envFile = Join-Path $dir '.env'
$pass = if (Test-Path $envFile) { (Select-String '^POSTGRES_PASS=(.+)$' $envFile).Matches.Groups[1].Value } else { $null }
if (-not $pass) { $pass = -join ((48..57) + (97..122) | Get-Random -Count 32 | ForEach-Object { [char]$_ }) }
@"
COMPOSE_FILE=docker-compose.yml;scenarios/disable-elasticsearch-service.yml;local/quick-tunnel.yml
POSTGRES_PASS=$pass
ELASTICSEARCH_ENABLED=false
ZAMMAD_HTTP_TYPE=https
"@ | Set-Content -Encoding ascii $envFile

docker compose pull
docker compose up -d

Write-Host 'Waiting for the public address...'
for ($i = 0; $i -lt 60; $i++) {
	$url = (docker compose logs cloudflare-tunnel 2>&1 | Select-String 'https://[a-z0-9-]+\.trycloudflare\.com' -AllMatches |
		ForEach-Object { $_.Matches.Value } | Select-Object -Last 1)
	if ($url) { break }
	Start-Sleep 5
}
if (-not $url) { throw 'Tunnel address not found. Check: docker compose logs cloudflare-tunnel' }
Write-Host "Zammad address: $url  (first start takes 5-10 minutes)"

# Запуск Plon одной командой (Windows).
# Сам ставит зависимости, собирает интерфейс и сервер, создаёт демо-базу
# и открывает сайт в браузере. Закрыли окно — сервер остановлен.
#
#   scripts\start.ps1            обычный запуск
#   scripts\start.ps1 -ResetDb   удалить базу и заново залить демо-данные
#   scripts\start.ps1 -NoBrowser не открывать браузер
param(
  [switch]$ResetDb,
  [switch]$NoBrowser,
  [int]$Port = 3100
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = 'Plon'

$Root     = Split-Path -Parent $PSScriptRoot
$Backend  = Join-Path $Root 'backend'
$Frontend = Join-Path $Root 'frontend'
$Url      = "http://localhost:$Port"

function Step($text) { Write-Host "`n>> $text" -ForegroundColor Cyan }
function Fail($text) {
  Write-Host "`n[ОШИБКА] $text" -ForegroundColor Red
  exit 1
}

# npm в Windows — это npm.cmd; при ошибке команды прекращаем запуск.
function Npm([string]$Dir, [string[]]$NpmArgs) {
  Push-Location $Dir
  try {
    & npm.cmd @NpmArgs
    if ($LASTEXITCODE -ne 0) { Fail "Команда «npm $($NpmArgs -join ' ')» в папке $(Split-Path -Leaf $Dir) завершилась с ошибкой." }
  } finally { Pop-Location }
}

# Самый свежий файл в папках исходников — чтобы пересобирать только после правок.
function Newest([string[]]$Paths) {
  $items = foreach ($p in $Paths) { if (Test-Path $p) { Get-ChildItem $p -Recurse -File } }
  ($items | Measure-Object LastWriteTime -Maximum).Maximum
}

function NeedsBuild([string]$Output, [string[]]$Sources) {
  if (-not (Test-Path $Output)) { return $true }
  return (Newest $Sources) -gt (Get-Item $Output).LastWriteTime
}

Write-Host '==============================================' -ForegroundColor Green
Write-Host '   Plon — B2B-площадка поставок для HoReCa'      -ForegroundColor Green
Write-Host '==============================================' -ForegroundColor Green

# --- 1. Node.js ---
Step 'Проверяю Node.js'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Fail 'Node.js не найден. Установите версию LTS (20 или новее) с https://nodejs.org и запустите снова.'
}
$major = [int]((& node -v).TrimStart('v').Split('.')[0])
if ($major -lt 20) { Fail "Нужен Node.js 20 или новее, установлен $(& node -v). Обновите с https://nodejs.org" }
Write-Host "   Node.js $(& node -v)"

# --- 2. Настройки сервера ---
$envFile = Join-Path $Backend '.env'
if (-not (Test-Path $envFile)) {
  Step 'Создаю настройки сервера (backend\.env)'
  $secret = [Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }) -as [byte[]])
  (Get-Content (Join-Path $Backend '.env.example') -Encoding UTF8) `
    -replace '^PORT=.*', "PORT=$Port" `
    -replace '^DB_DRIVER=.*', 'DB_DRIVER=pglite' `
    -replace '^JWT_SECRET=.*', "JWT_SECRET=$secret" |
    Set-Content $envFile -Encoding UTF8
} else {
  # Порт берём из .env, если там задан другой.
  $envPort = (Select-String -Path $envFile -Pattern '^PORT=(\d+)' | Select-Object -First 1)
  if ($envPort -and -not $PSBoundParameters.ContainsKey('Port')) {
    $Port = [int]$envPort.Matches[0].Groups[1].Value
    $Url = "http://localhost:$Port"
  }
}

# --- 3. Останавливаем прежний сервер Plon на этом порту (база не любит двух владельцев) ---
$listeners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
foreach ($l in $listeners) {
  $proc = Get-Process -Id $l.OwningProcess -ErrorAction SilentlyContinue
  if ($proc -and $proc.ProcessName -eq 'node') {
    Step "Останавливаю прежний запуск Plon (порт $Port)"
    Stop-Process -Id $proc.Id -Force
    Start-Sleep -Milliseconds 800
  } elseif ($proc) {
    Fail "Порт $Port занят программой «$($proc.ProcessName)». Закройте её или запустите: scripts\start.ps1 -Port 3200"
  }
}

# --- 4. Зависимости (только при первом запуске) ---
if (-not (Test-Path (Join-Path $Backend 'node_modules'))) {
  Step 'Устанавливаю зависимости сервера (первый запуск, 1–3 минуты)'
  Npm $Backend @('install', '--no-fund', '--no-audit')
}
if (-not (Test-Path (Join-Path $Frontend 'node_modules'))) {
  Step 'Устанавливаю зависимости интерфейса (первый запуск, 1–3 минуты)'
  Npm $Frontend @('install', '--no-fund', '--no-audit')
}

# --- 5. Сборка (только если что-то менялось) ---
if (NeedsBuild (Join-Path $Frontend 'dist\index.html') @((Join-Path $Frontend 'src'), (Join-Path $Frontend 'index.html'))) {
  Step 'Собираю интерфейс'
  Npm $Frontend @('run', 'build')
}
if (NeedsBuild (Join-Path $Backend 'dist\server.js') @((Join-Path $Backend 'src'))) {
  Step 'Собираю сервер'
  Npm $Backend @('run', 'build')
}

# --- 6. База данных с демо-данными ---
$dbDir = Join-Path $Backend '.pglite'
if ($ResetDb -and (Test-Path $dbDir)) {
  Step 'Удаляю базу данных'
  Remove-Item $dbDir -Recurse -Force
}
if (-not (Test-Path $dbDir)) {
  Step 'Создаю базу и заливаю демо-данные'
  Npm $Backend @('run', 'seed')
}

# --- 7. Запуск ---
Step "Запускаю сервер: $Url"
$server = Start-Process node -ArgumentList 'dist/server.js' -WorkingDirectory $Backend -NoNewWindow -PassThru

$ready = $false
for ($i = 0; $i -lt 60 -and -not $server.HasExited; $i++) {
  try {
    # 127.0.0.1, а не localhost: PowerShell 5.1 сначала ждёт ответа по IPv6.
    Invoke-WebRequest "http://127.0.0.1:$Port/api/v1/catalog/categories" -UseBasicParsing -TimeoutSec 5 | Out-Null
    $ready = $true
    break
  } catch { Start-Sleep -Seconds 1 }
}
if (-not $ready) { Fail 'Сервер не запустился — сообщение об ошибке выше.' }

if (-not $NoBrowser) { Start-Process $Url }

Write-Host ''
Write-Host '==============================================' -ForegroundColor Green
Write-Host "  Plon работает:   $Url"                        -ForegroundColor Green
Write-Host "  Консоль админа:  $Url/admin/"                 -ForegroundColor Green
Write-Host ''
Write-Host '  Демо-входы (пароли — в README.md):'
Write-Host '    restaurant@plon.local   ресторан'
Write-Host '    farmer@plon.local       фермер'
Write-Host '    driver@plon.local       водитель'
Write-Host '    admin@plon.local        администратор (/admin)'
Write-Host ''
Write-Host '  Чтобы остановить — закройте это окно или нажмите Ctrl+C.' -ForegroundColor Yellow
Write-Host '==============================================' -ForegroundColor Green

Wait-Process -Id $server.Id

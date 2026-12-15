# Private, optional Windows CPU runtime. No global install. All files stay under artifacts.
[CmdletBinding()]
param(
  [switch]$Download,
  [switch]$PrepareOnly,
  [ValidateRange(1,128)] [int]$Threads = 6
)
$ErrorActionPreference = 'Stop'
$folder = Join-Path $PSScriptRoot '..\artifacts\local-ai'
New-Item -Path $folder -ItemType Directory -Force | Out-Null

function Confirm-TazynAsset([string]$Path, [string]$Url, [string]$Sha256) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    if (-not $Download) { throw "Missing $Path. Use -Download once while online to prepare this computer." }
    $pending = "$Path.partial"
    & curl.exe --fail --location --retry 2 --output $pending $Url
    if ($LASTEXITCODE -ne 0) { throw "Download failed for $Path" }
    if ((Get-FileHash -LiteralPath $pending -Algorithm SHA256).Hash -ne $Sha256) {
      throw "Checksum failed for $pending. Do not use this file."
    }
    Move-Item -LiteralPath $pending -Destination $Path
  }
  if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Sha256) {
    throw "Checksum failed for $Path. No runtime was started."
  }
}

$model = Join-Path $folder 'Qwen3-4B-Q4_K_M.gguf'
$archive = Join-Path $folder 'runtime.zip'
$runtime = Join-Path $folder 'runtime-b13171'
Confirm-TazynAsset $model 'https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/bc640142c66e1fdd12af0bd68f40445458f3869b/Qwen3-4B-Q4_K_M.gguf' '7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5'
Confirm-TazynAsset $archive 'https://github.com/ggml-org/llama.cpp/releases/download/b13171/llama-b13171-bin-win-cpu-x64.zip' '5d91f747a77f5418ba825ec7f6b7a51c31fdbada720a51ad6ba3c3982525fbef'
Expand-Archive -LiteralPath $archive -DestinationPath $runtime -Force
$server = Join-Path $runtime 'llama-server.exe'
if (-not (Test-Path -LiteralPath $server -PathType Leaf)) { throw "Missing server executable after extraction." }
if ($PrepareOnly) {
  Write-Output 'Verified local model and llama.cpp runtime archive. Ready for offline startup.'
  return
}
Write-Output 'Serving qwen3-4b on http://127.0.0.1:18080/v1. Use Ctrl+C to stop.'
& $server -m $model -a qwen3-4b --host 127.0.0.1 --port 18080 -t $Threads -c 8192 -np 1 --jinja --reasoning off
exit $LASTEXITCODE

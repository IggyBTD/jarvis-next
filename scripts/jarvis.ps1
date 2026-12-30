# Dot-source once per PowerShell window:  . .\scripts\jarvis.ps1
# Then: Stop-Jarvis, Start-Jarvis (server, agent, app), or Restart-Jarvis.
$JarvisRoot = Split-Path $PSScriptRoot -Parent

# What counts as ours. Plain patterns, so they can be read here and are tested (tests/unit/rv-stop.test.js). A match is stopped with
# its child processes, so it must never rest on a word another project uses too.
$JarvisRunners = '^(node|cargo|rustc|msedge|chrome|msedgewebview2)\.exe$'   # count when their command line names a file under this folder
$JarvisWindow = 'WindowTitle = ''jarvis (server|agent|app)''; Set-Location'  # the windows Start-Jarvis opens
$JarvisByHand = '(^|[\s"])(\.[\\/])?(server[\\/]index\.js|agent[\\/]index\.js|sidecars[\\/][\w-]+[\\/]server\.m?js)("|\s|$)'  # relative: could be any project's
$JarvisPorts = @(7410, 7421, 7422, 5174, 8765, 4001)

function Test-JarvisProcess($proc, $listening) {
  if ($proc.ProcessId -eq $PID -or $proc.Name -eq 'claude.exe') { return $false }
  $under = "$JarvisRoot\"   # with the separator, so a folder next to this one with a longer name is not ours
  $ignoreCase = [StringComparison]::OrdinalIgnoreCase
  # the app, our window, the desktop helper, what cargo and npm built here
  if ($proc.ExecutablePath -and $proc.ExecutablePath.StartsWith($under, $ignoreCase)) { return $true }
  $cmd = "$($proc.CommandLine)"
  if ($proc.Name -match $JarvisRunners -and $cmd.Replace('/', '\').IndexOf($under, $ignoreCase) -ge 0) { return $true }
  if ($proc.Name -eq 'pwsh.exe' -and $cmd -match $JarvisWindow -and $cmd.IndexOf("'$JarvisRoot'", $ignoreCase) -ge 0) { return $true }
  # "node server/index.js" typed by hand: ours only if it is the one listening on a JARVIS port
  return ($proc.Name -eq 'node.exe' -and $listening -contains $proc.ProcessId -and $cmd -match $JarvisByHand)
}

function Stop-Jarvis {
  $listening = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $JarvisPorts -contains $_.LocalPort } | ForEach-Object { $_.OwningProcess })
  Get-CimInstance Win32_Process |
    Where-Object { Test-JarvisProcess $_ $listening } |
    ForEach-Object { Write-Host "stopping $($_.Name) $($_.ProcessId)"; & taskkill /PID $_.ProcessId /T /F *> $null }
  Start-Sleep 2
  $left = netstat -ano | Select-String 'LISTENING' | Select-String ":($($JarvisPorts -join '|'))\s"
  if ($left) { Write-Warning "still listening:`n$left" } else { Write-Host 'all stopped' }
}

function Start-Jarvis {
  # each part gets its own window. Only the server needs the token key: it inherits it from this process (never on a command line, where
  # every program can read it), and the agent and the app are started after it is removed again.
  $key = [Environment]::GetEnvironmentVariable('JARVIS_TOKEN_KEY', 'User')
  if (-not $key) { Write-Warning 'JARVIS_TOKEN_KEY is not set (Google sign-in will fail)' }
  foreach ($p in @(@('server', 'npm run server'), @('agent', 'npm run agent'), @('app', 'node scripts/launch-app.js'))) {
    if ($p[0] -eq 'server' -and $key) { $env:JARVIS_TOKEN_KEY = $key } else { Remove-Item Env:JARVIS_TOKEN_KEY -ErrorAction SilentlyContinue }
    $cmd = "`$host.UI.RawUI.WindowTitle = 'jarvis $($p[0])'; Set-Location '$JarvisRoot'; $($p[1])"
    Start-Process pwsh -ArgumentList '-NoExit', '-Command', $cmd
    Start-Sleep 3   # server and agent first, so the app finds them
  }
  Remove-Item Env:JARVIS_TOKEN_KEY -ErrorAction SilentlyContinue
}

function Restart-Jarvis { Stop-Jarvis; Start-Jarvis }

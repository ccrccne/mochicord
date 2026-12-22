# Solo para GitHub: instala Discord y Mochicord en una PC limpia, abre Discord, y lo quita todo.
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'Esta prueba instala y quita Discord. Corre solo en GitHub.' }
$datos = "$env:LOCALAPPDATA\Mochicord"
$registro = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Mochicord'
$aviso = "$env:TEMP\mochicord-error.txt"

function Assert-That($bien, $que) { if (-not $bien) { if (Test-Path $aviso) { Get-Content $aviso }; throw "MAL: $que" }; "OK    $que" }
function Invoke-Mochicord($exe, $opciones) {
    $p = Start-Process $exe -ArgumentList ($opciones + '--silencio') -PassThru
    if (-not $p.WaitForExit(120000)) { throw "no terminó: $opciones" }
    Assert-That ($p.ExitCode -eq 0) "$opciones"
}
function Wait-Until($condicion, $segundos) {
    for ($i = 0; $i -lt $segundos -and -not (& $condicion); $i++) { Start-Sleep 1 }
    [bool](& $condicion)
}

Invoke-WebRequest 'https://discord.com/api/downloads/distributions/app/installers/latest?channel=stable&platform=win&arch=x64' -OutFile "$env:TEMP\DiscordSetup.exe" -UseBasicParsing
Assert-That ((Get-AuthenticodeSignature "$env:TEMP\DiscordSetup.exe").Status -eq 'Valid') 'el instalador de Discord es el oficial'
Start-Process "$env:TEMP\DiscordSetup.exe" -ArgumentList '-s'
$asar = { Get-ChildItem "$env:LOCALAPPDATA\Discord\app-*\resources\app.asar" -ErrorAction SilentlyContinue | Select-Object -First 1 }
Assert-That (Wait-Until $asar 180) 'Discord instalado'
Start-Sleep 20
$antes = (Get-FileHash (& $asar).FullName).Hash

Invoke-Mochicord "$PSScriptRoot\..\bin\Mochicord.exe" @('--instalar')
Assert-That (Test-Path "$datos\Mochicord.exe") 'programa instalado'
Assert-That ((Get-ItemProperty $registro).Publisher -eq 'ccrccne') 'sale en las aplicaciones de Windows'
Invoke-Mochicord "$datos\Mochicord.exe" @('--normal')
Assert-That (Wait-Until { Test-Path "$env:APPDATA\Mochicord\settings" } 90) 'Discord abre con Mochicord'
Assert-That (Wait-Until { Get-Process Discord -ErrorAction SilentlyContinue } 5) 'Discord sigue abierto'
Remove-Item "$datos\programa\normal\renderer.js" -ErrorAction SilentlyContinue
Get-ChildItem "$env:LOCALAPPDATA\Discord\app-*\resources\app.asar\index.js" | Remove-Item
Invoke-Mochicord "$datos\Mochicord.exe" @('--reparar')
Assert-That ((Test-Path "$datos\programa\normal\renderer.js") -and (Test-Path "$env:LOCALAPPDATA\Discord\app-*\resources\app.asar\index.js")) 'Reparar repone lo que falta'
Assert-That (Wait-Until { Get-Process Discord -ErrorAction SilentlyContinue } 20) 'Discord abre reparado'
Invoke-Mochicord "$datos\Mochicord.exe" @('--desinstalar')
Assert-That (-not (Test-Path $registro)) 'ya no sale en Windows'
Assert-That ((Get-FileHash (& $asar).FullName).Hash -eq $antes) 'Discord quedó idéntico'
Assert-That (Wait-Until { -not (Test-Path "$datos\Mochicord.exe") } 15) 'el programa se borró'

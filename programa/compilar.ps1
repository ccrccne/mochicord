# Compila el programa de Mochicord con el compilador de C# que trae Windows.
#   compilar.ps1 -Pruebas                    compila y corre las pruebas
#   compilar.ps1 -Phoenix carpeta            arma Mochicord.exe con los dos Discord dentro
# Antes hay que compilar "normal" (pnpm buildStandalone --disable-updater) y los plugins de "phoenix".
param([switch]$Pruebas, [string]$Phoenix)
$ErrorActionPreference = 'Stop'
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$raiz = Split-Path -Parent $aqui
$f = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$salida = Join-Path $aqui 'bin'
New-Item -ItemType Directory -Force $salida | Out-Null
$opciones = @('/nologo', '/platform:x64', '/optimize+', '/codepage:65001', '/warnaserror+') + ('WPF\PresentationFramework', 'WPF\PresentationCore', 'WPF\WindowsBase', 'System.Xaml', 'System', 'System.Core', 'System.Web.Extensions', 'System.IO.Compression', 'Microsoft.CSharp' | ForEach-Object { "/r:$f\$_.dll" })
$fuentes = (Get-ChildItem "$aqui\src\*.cs").FullName

if ($Pruebas) {
    & "$f\csc.exe" $opciones /target:exe /main:Mochicord.Pruebas "/out:$salida\pruebas.exe" $fuentes "$aqui\pruebas\Pruebas.cs"
    if ($LASTEXITCODE -ne 0) { throw 'no compiló' }
    & "$salida\pruebas.exe"
    exit $LASTEXITCODE
}

$carga = Join-Path $salida 'carga'
if (Test-Path $carga) { Remove-Item -Recurse -Force $carga }
New-Item -ItemType Directory -Force "$carga\normal", "$carga\phoenix" | Out-Null
foreach ($n in 'patcher.js', 'preload.js', 'renderer.js', 'renderer.css', 'package.json', 'patcher.js.LEGAL.txt', 'renderer.js.LEGAL.txt') { Copy-Item "$raiz\normal\dist\desktop\$n" "$carga\normal" }
Copy-Item "$raiz\LICENSE", "$raiz\AUTHORS.md", "$raiz\normal\NOTICE" "$carga\normal"
foreach ($n in 'mochicord.dll', 'mochicord-inject.exe', 'LICENSE', 'NOTICE') { Copy-Item (Join-Path $Phoenix $n) "$carga\phoenix" }
node "$aqui\plugins.mjs" "$carga\plugins.json"
if ($LASTEXITCODE -ne 0) { throw 'falló la lista de plugins' }
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$zip = "$salida\carga.zip"
if (Test-Path $zip) { Remove-Item $zip }
$z = [IO.Compression.ZipFile]::Open($zip, 'Create')
Get-ChildItem $carga -Recurse -File | ForEach-Object { [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($z, $_.FullName, $_.FullName.Substring($carga.Length + 1).Replace('\', '/')) }
$z.Dispose()
& "$f\csc.exe" $opciones /target:winexe /main:Mochicord.Programa "/win32icon:$aqui\icono.ico" "/resource:$zip,carga.zip" "/resource:$aqui\src\ventana.xaml,ventana.xaml" "/resource:$aqui\icono.png,icono.png" "/resource:$aqui\slime.png,slime.png" "/resource:$aqui\slime-parpadeo.png,slime-parpadeo.png" "/out:$salida\Mochicord.exe" $fuentes
if ($LASTEXITCODE -ne 0) { throw 'no compiló' }
"Listo: $salida\Mochicord.exe"

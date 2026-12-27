$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$sdk = $env:ANDROID_SDK_ROOT
if (-not $sdk) { $sdk = $env:ANDROID_HOME }
if (-not $sdk -and $env:LOCALAPPDATA) { $sdk = Join-Path $env:LOCALAPPDATA "Android\Sdk" }
if (-not $sdk -or -not (Test-Path $sdk)) {
  throw "Android SDK not found. Set ANDROID_SDK_ROOT or install Android SDK platform-tools/build-tools."
}
$bt = Join-Path $sdk "build-tools\35.0.0"
if (-not (Test-Path $bt)) {
  $bt = Get-ChildItem (Join-Path $sdk "build-tools") -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName
}
$androidJar = Join-Path $sdk "platforms\android-35\android.jar"
if (-not (Test-Path $androidJar)) {
  $platDir = Get-ChildItem (Join-Path $sdk "platforms") -Directory -Filter "android-*" -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName
  if ($platDir) { $androidJar = Join-Path $platDir "android.jar" }
}
if (-not $bt -or -not (Test-Path $androidJar)) {
  throw "Android build-tools or platform android.jar not found under $sdk"
}

$jdkDir = Get-ChildItem "C:\Program Files\Microsoft" -Directory -Filter "jdk-17*" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
if (-not $jdkDir) {
  $jdkDir = Get-ChildItem "C:\Program Files\Eclipse Adoptium" -Directory -Filter "jdk-17*" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $jdkDir -and $env:JAVA_HOME) { $jdkDir = $env:JAVA_HOME }
if (-not $jdkDir) { throw "JDK 17 not found" }

$jdkBin = Join-Path $jdkDir "bin"
$env:JAVA_HOME = $jdkDir
$env:Path = "$jdkBin;$bt;" + $env:Path

$buildDir = Join-Path $root "build"
$distDir = Join-Path $root "dist"
if (Test-Path $buildDir) { Remove-Item -Recurse -Force $buildDir }
New-Item -ItemType Directory -Force "$buildDir\res_flat", "$buildDir\gen", "$buildDir\classes", "$buildDir\dex", $distDir | Out-Null

Write-Host "[1/5] Compiling resources with aapt2..."
& "$bt\aapt2.exe" compile --dir (Join-Path $root "res") -o "$buildDir\res.zip"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[2/5] Linking APK resources & generating R.java..."
& "$bt\aapt2.exe" link -o "$buildDir\unaligned.apk" `
  -I $androidJar `
  --manifest (Join-Path $root "AndroidManifest.xml") `
  --java "$buildDir\gen" `
  "$buildDir\res.zip"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[3/5] Compiling Java sources with javac..."
$javaFiles = @(Get-ChildItem (Join-Path $root "src") -Recurse -Filter "*.java" | ForEach-Object { $_.FullName })
$javaFiles += @(Get-ChildItem "$buildDir\gen" -Recurse -Filter "*.java" | ForEach-Object { $_.FullName })
& "$jdkBin\javac.exe" -encoding UTF-8 -source 11 -target 11 -classpath $androidJar -d "$buildDir\classes" @javaFiles
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[4/5] Converting bytecode to classes.dex with d8..."
$classFiles = @(Get-ChildItem "$buildDir\classes" -Recurse -Filter "*.class" | ForEach-Object { $_.FullName })
& "$jdkBin\java.exe" -cp "$bt\lib\d8.jar" com.android.tools.r8.D8 --min-api 26 --lib $androidJar --output "$buildDir\dex" @classFiles
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[5/5] Packaging, zipaligning & signing PocketGPT.apk..."
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$buildDir\unaligned.apk", [System.IO.Compression.ZipArchiveMode]::Update)
try {
  $dexEntry = $zip.GetEntry("classes.dex")
  if ($dexEntry) { $dexEntry.Delete() }
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$buildDir\dex\classes.dex", "classes.dex", [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
} finally {
  $zip.Dispose()
}

$alignedApk = Join-Path $buildDir "aligned.apk"
& "$bt\zipalign.exe" -f -p 4 "$buildDir\unaligned.apk" $alignedApk
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$keystoreDir = Join-Path $root ".keystore"
New-Item -ItemType Directory -Force $keystoreDir | Out-Null
$keystore = Join-Path $keystoreDir "pocketgpt.p12"
if (-not (Test-Path $keystore)) {
  & "$jdkBin\keytool.exe" -genkeypair -v -keystore $keystore -storetype PKCS12 -alias pocketgpt `
    -keyalg RSA -keysize 2048 -validity 9125 `
    -storepass pocketgpt-local -keypass pocketgpt-local `
    -dname "CN=PocketGPT Local, OU=Personal, O=PocketGPT, L=Local, S=Local, C=CN"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$finalApk = Join-Path $distDir "PocketGPT.apk"
& "$jdkBin\java.exe" -jar "$bt\lib\apksigner.jar" sign --ks $keystore --ks-key-alias pocketgpt --ks-pass pass:pocketgpt-local --key-pass pass:pocketgpt-local --out $finalApk $alignedApk
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& "$jdkBin\java.exe" -jar "$bt\lib\apksigner.jar" verify --print-certs $finalApk
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Get-Item $finalApk | Select-Object FullName, Length

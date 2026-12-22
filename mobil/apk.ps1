# Notita telefon uygulamasını derler: mobil klasöründe "npm.cmd run apk". Çıktı: C:\Android\apk\Notita.apk
$ErrorActionPreference = 'Stop'
$env:ANDROID_HOME = 'C:\Android\sdk'
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:GRADLE_USER_HOME = 'C:\Android\gradle-home'
# Kullanici klasorundeki u harfi Java'nin gecici soketlerini bozuyor.
$env:TEMP = 'C:\Android\tmp'
$env:TMP = $env:TEMP
Set-Location $PSScriptRoot
if (-not (Test-Path 'C:\Android\anahtar\notita.properties')) { throw 'Imza anahtari yok: C:\Android\anahtar\notita.properties' }
npm.cmd run hazirla
if ($LASTEXITCODE) { throw 'Web dosyalari hazirlanamadi.' }
Set-Location android
.\gradlew.bat assembleRelease --console=plain
if ($LASTEXITCODE) { throw 'Derleme basarisiz.' }
Copy-Item 'app\build\outputs\apk\release\app-release.apk' 'C:\Android\apk\Notita.apk' -Force
Write-Host 'Hazir: C:\Android\apk\Notita.apk'

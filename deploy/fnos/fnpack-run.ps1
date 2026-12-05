# fnpack-run.ps1 - shared fnpack build wrapper for fnOS app projects.
#
# Dot-source this file, then call Invoke-FnpackBuild:
#   . (Join-Path $PSScriptRoot "..\fnpack-run.ps1")
#   Invoke-FnpackBuild -ProjectDir $PkgDir -NoSign
#
# Supported toolchains (both binaries live next to this file):
#   1.2.3  Windows binary only, never signs.
#   1.3.3 / 1.3.4  Sign packages with -Key/-Cert; --nosign for local debugging.
#          Runner Auto tries the Windows binary first and, when it fails with
#          the known "sync ... Access is denied" packing error (reproduced on
#          1.3.3, fixed in 1.3.4), retries through WSL with the matching
#          fnpack-<version>-linux-amd64.
#
# Unsigned packages are for local debugging only and cannot be submitted to
# the fnOS store. Certificate flow:
#   https://developer.fnnas.com/docs/quick-started/app-signing/

try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

$script:FnpackRoot = $PSScriptRoot

function Get-FnpackManifestValue {
    param([string]$Path, [string]$Key)
    if (-not (Test-Path $Path)) { return "" }
    $line = Select-String -Path $Path -Pattern ("^" + [regex]::Escape($Key) + "\s*=\s*(.+?)\s*$") -Encoding UTF8 | Select-Object -First 1
    if ($line) { return $line.Matches[0].Groups[1].Value }
    return ""
}

function ConvertTo-WslPath {
    param([string]$Path)
    $full = [System.IO.Path]::GetFullPath($Path)
    if ($full -match '^([A-Za-z]):\\(.*)$') {
        return "/mnt/" + $Matches[1].ToLowerInvariant() + "/" + ($Matches[2] -replace '\\', '/')
    }
    throw "Only drive-letter paths are supported for WSL builds: $Path"
}

function Quote-WindowsArg {
    param([string]$Arg)
    if ($Arg -match '[\s"]') { return '"' + ($Arg -replace '"', '\"') + '"' }
    return $Arg
}

function Quote-BashArg {
    param([string]$Arg)
    if ($Arg -match "[\s'`"$\\]") { return "'" + ($Arg -replace "'", "'\''") + "'" }
    return $Arg
}

function Invoke-Native {
    param(
        [Parameter(Mandatory)][string]$FileName,
        [Parameter(Mandatory)][string]$Arguments,
        [string]$WorkDir = ""
    )
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $FileName
    $psi.Arguments = $Arguments
    if ($WorkDir) { $psi.WorkingDirectory = $WorkDir }
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    try {
        $psi.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
        $psi.StandardErrorEncoding = New-Object System.Text.UTF8Encoding($false)
    } catch { }

    $proc = [System.Diagnostics.Process]::Start($psi)
    $stdout = $proc.StandardOutput.ReadToEnd()
    $stderr = $proc.StandardError.ReadToEnd()
    $proc.WaitForExit()
    $output = (($stdout.TrimEnd()) + "`n" + ($stderr.TrimEnd())).Trim()
    if ($output) { Write-Host $output }
    return [pscustomobject]@{ ExitCode = $proc.ExitCode; Output = $output }
}

function Test-WslAvailable {
    if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) { return $false }
    $result = Invoke-Native -FileName "wsl.exe" -Arguments "-e true" 2>$null
    return ($result.ExitCode -eq 0)
}

function Resolve-FnpackBinary {
    param(
        [ValidateSet("1.2.3", "1.3.3", "1.3.4")][string]$Version,
        [ValidateSet("windows", "wsl")][string]$Platform,
        [string]$PreferredRoot = ""
    )
    $name = if ($Platform -eq "wsl") { "fnpack-$Version-linux-amd64" } else { "fnpack-$Version-windows-amd64" }
    $roots = @()
    if ($PreferredRoot) { $roots += $PreferredRoot }
    $roots += $script:FnpackRoot
    foreach ($root in $roots) {
        $path = Join-Path $root $name
        if (Test-Path $path) { return $path }
    }
    throw "fnpack $Version ($Platform) not found under: $($roots -join ', '). Download from https://developer.fnnas.com/docs/cli/fnpack/"
}

function Remove-PartialFpk {
    param([string]$ProjectDir, [string]$AppName)
    Get-ChildItem $ProjectDir -Force -Filter (".$AppName.fpk-*") -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
}

function Test-FpkArtifact {
    param([string]$ProjectDir, [string]$AppName)
    # fnpack 1.3.x can report a packing failure while still exiting 0, so the
    # artifact itself is the only reliable success signal.
    return (Test-Path (Join-Path $ProjectDir "$AppName.fpk"))
}

function Invoke-FnpackWindows {
    param([string]$Binary, [string]$WorkDir, [string]$Arguments)
    # The official Windows binary has no .exe suffix; copy it so the process
    # can be started without relying on shell association.
    $exe = Join-Path $env:TEMP ("fnpack-" + [guid]::NewGuid().ToString("N") + ".exe")
    Copy-Item $Binary $exe
    try {
        return Invoke-Native -FileName $exe -Arguments ("build " + $Arguments).TrimEnd() -WorkDir $WorkDir
    } finally {
        Remove-Item $exe -Force -ErrorAction SilentlyContinue
    }
}

function Invoke-FnpackWsl {
    param([string]$Binary, [string]$WorkDir, [string]$Arguments)
    $wslBin = ConvertTo-WslPath $Binary
    $wslDir = ConvertTo-WslPath $WorkDir
    $command = "chmod +x '$wslBin' 2>/dev/null; cd '$wslDir' && '$wslBin' build $Arguments"
    return Invoke-Native -FileName "wsl.exe" -Arguments ("-e bash -lc " + (Quote-WindowsArg $command))
}

function Invoke-FnpackBuild {
    param(
        [Parameter(Mandatory)][string]$ProjectDir,
        [string]$AppName = "",
        [ValidateSet("1.2.3", "1.3.3", "1.3.4")][string]$FnpackVersion = "1.3.4",
        [string]$FnpackPath = "",
        [string]$Key = "",
        [string]$Cert = "",
        [switch]$NoSign,
        [ValidateSet("Auto", "Windows", "Wsl")][string]$Runner = "Auto"
    )
    $ProjectDir = [System.IO.Path]::GetFullPath($ProjectDir)
    if (-not (Test-Path $ProjectDir)) { throw "ProjectDir not found: $ProjectDir" }
    if (-not $AppName) { $AppName = Get-FnpackManifestValue (Join-Path $ProjectDir "manifest") "appname" }
    if (-not $AppName) { throw "Cannot determine appname from $ProjectDir\manifest" }

    $signing = [bool]($Key -and $Cert)
    if ([bool]$Key -ne [bool]$Cert) { throw "Pass both -Key and -Cert, or neither." }
    if ($signing) {
        if (-not (Test-Path $Key)) { throw "Signing key not found: $Key" }
        if (-not (Test-Path $Cert)) { throw "Signing certificate not found: $Cert" }
    }
    if ($signing -and $FnpackVersion -eq "1.2.3") {
        throw "fnpack 1.2.3 cannot sign packages. Use -FnpackVersion 1.3.3/1.3.4 (or omit -FnpackVersion)."
    }

    $argumentsList = New-Object System.Collections.Generic.List[string]
    if ($FnpackVersion -ne "1.2.3") {
        if ($signing) {
            $variables = @{ "--key" = $Key; "--cert" = $Cert }
            foreach ($name in @("--key", "--cert")) {
                $argumentsList.Add($name)
                $argumentsList.Add($variables[$name])
            }
        } else {
            $argumentsList.Add("--nosign")
            Write-Host "  WARNING: unsigned package (-NoSign or no -Key/-Cert); it cannot be submitted to the fnOS store." -ForegroundColor Yellow
        }
    }

    $runner = $Runner
    if ($FnpackVersion -eq "1.2.3" -and $runner -eq "Wsl") { throw "fnpack 1.2.3 has no Linux copy configured; use -Runner Windows." }

    $windowsBinary = if ($FnpackPath) { (Resolve-Path $FnpackPath).Path } else { Resolve-FnpackBinary $FnpackVersion "windows" }
    $artifact = Join-Path $ProjectDir "$AppName.fpk"
    $windowsArgs = ($argumentsList | ForEach-Object { Quote-WindowsArg $_ }) -join " "
    $wslArgs = ($argumentsList | ForEach-Object {
            if ($_ -eq $Key) { Quote-BashArg (ConvertTo-WslPath $Key) }
            elseif ($_ -eq $Cert) { Quote-BashArg (ConvertTo-WslPath $Cert) }
            else { Quote-BashArg $_ }
        }) -join " "

    if ($runner -eq "Windows" -or $FnpackVersion -eq "1.2.3") {
        Remove-Item $artifact -Force -ErrorAction SilentlyContinue
        $result = Invoke-FnpackWindows -Binary $windowsBinary -WorkDir $ProjectDir -Arguments $windowsArgs
        if (-not (Test-FpkArtifact $ProjectDir $AppName)) {
            throw "fnpack build failed (exit $($result.ExitCode))."
        }
        return [pscustomobject]@{ AppName = $AppName; FnpackVersion = $FnpackVersion; Runner = "Windows"; Signed = $signing; FpkPath = $artifact }
    }

    if ($runner -eq "Wsl") {
        if (-not (Test-WslAvailable)) { throw "WSL is not available; install WSL or use -Runner Windows." }
        Remove-Item $artifact -Force -ErrorAction SilentlyContinue
        $linuxBinary = Resolve-FnpackBinary $FnpackVersion "wsl" (Split-Path $windowsBinary)
        $result = Invoke-FnpackWsl -Binary $linuxBinary -WorkDir $ProjectDir -Arguments $wslArgs
        if (-not (Test-FpkArtifact $ProjectDir $AppName)) {
            throw "fnpack build via WSL failed (exit $($result.ExitCode))."
        }
        return [pscustomobject]@{ AppName = $AppName; FnpackVersion = $FnpackVersion; Runner = "Wsl"; Signed = $signing; FpkPath = $artifact }
    }

    # Runner Auto: prefer the native Windows binary, fall back to WSL only for
    # the known packing failure (observed on 1.3.3; 1.3.4 fixed it locally).
    Remove-Item $artifact -Force -ErrorAction SilentlyContinue
    $result = Invoke-FnpackWindows -Binary $windowsBinary -WorkDir $ProjectDir -Arguments $windowsArgs
    if (Test-FpkArtifact $ProjectDir $AppName) {
        return [pscustomobject]@{ AppName = $AppName; FnpackVersion = $FnpackVersion; Runner = "Windows"; Signed = $signing; FpkPath = $artifact }
    }
    if ($result.Output -notmatch "Access is denied") {
        if ($result.Output -match "Invalid version") {
            throw "fnpack rejected the package version. fnpack 1.3.3/1.3.4 only accept x.y.z or x.y.z-r<number>; use -FnpackVersion 1.2.3 for upstream versions like 1.0.0-rc.47, or map the version explicitly."
        }
        throw "fnpack build failed (exit $($result.ExitCode)). Pass -Runner Wsl to build through WSL."
    }
    Write-Host "  Windows fnpack $FnpackVersion failed while packing; retrying through WSL." -ForegroundColor Yellow
    if (-not (Test-WslAvailable)) {
        throw "Windows fnpack failed with 'Access is denied' and WSL is not available. Use -FnpackVersion 1.2.3 or fix WSL."
    }
    Remove-PartialFpk $ProjectDir $AppName
    $linuxBinary = Resolve-FnpackBinary $FnpackVersion "wsl" (Split-Path $windowsBinary)
    $wslResult = Invoke-FnpackWsl -Binary $linuxBinary -WorkDir $ProjectDir -Arguments $wslArgs
    if (-not (Test-FpkArtifact $ProjectDir $AppName)) {
        throw "fnpack build via WSL failed (exit $($wslResult.ExitCode))."
    }
    return [pscustomobject]@{ AppName = $AppName; FnpackVersion = $FnpackVersion; Runner = "Wsl"; Signed = $signing; FpkPath = $artifact }
}

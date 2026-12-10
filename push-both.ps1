$src = "C:\Users\HP\Desktop\hh"
$rel = "C:\Users\HP\Desktop\hh-release"
$cleanRepo = "https://github.com/jsrhimanshh/himanshu-vip-bot.git"
$relRepo   = "https://github.com/jsrhimanshh/himanshu-bot-release.git"

Set-Location $src
Remove-Item ".\auth_info_baileys",".\phone.txt",".\session",".\sessions",".\*.bak" -Recurse -Force -ErrorAction SilentlyContinue

node --check index.js
if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: index.js me syntax error hai!" -ForegroundColor Red
    exit 1
}

# 1. Clean repo (himanshu-vip-bot) push
git remote remove origin 2>$null
git remote add origin $cleanRepo
git rm -r --cached --ignore-unmatch auth_info_baileys session sessions phone.txt .env index.js.bak | Out-Null
git add .
if (git status --porcelain) { git commit -m "update bot commands and clean headers" }
git branch -M main
git push -u origin main --force
if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: himanshu-vip-bot push fail hua!" -ForegroundColor Red
    exit 1
}

# 2. Fresh hh-release folder banao
if (Test-Path $rel) { Remove-Item $rel -Recurse -Force }
New-Item -ItemType Directory -Path $rel | Out-Null
robocopy $src $rel /E /XD node_modules .git auth_info_baileys session sessions temp tmp ov_cache .cache .npm logs .wwebjs_cache /XF phone.txt push-both.ps1 .env *.bak *.log *.zip *.rar *.7z baileys_store*.json store.json | Out-Null

# 3. Fast & Lightweight Lock
Set-Location $rel
$obfBin = "$src\node_modules\.bin\javascript-obfuscator.cmd"

if (Test-Path $obfBin) {
    Write-Host "Locking code cleanly..." -ForegroundColor Cyan
    & $obfBin index.js --output index.locked.js --compact true --string-array true --string-array-threshold 0.4
    Move-Item index.locked.js index.js -Force

    if (Test-Path ".\commands") {
        & $obfBin ".\commands" --output ".\commands_locked" --compact true --string-array true --string-array-threshold 0.4
        if (Test-Path ".\commands_locked") {
            Remove-Item ".\commands" -Recurse -Force
            Rename-Item ".\commands_locked" "commands"
        }
    }
}

node --check index.js
if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: Locked index.js me syntax error aaya!" -ForegroundColor Red
    exit 1
}

# 4. Locked release repo (himanshu-bot-release) push with auto 1-by-1 fallback
Remove-Item .git -Recurse -Force -ErrorAction SilentlyContinue
git init | Out-Null
git config http.postBuffer 524288000
git config http.version HTTP/1.1
git branch -M main
git remote add origin $relRepo

$allFiles = @(Get-ChildItem -Path $rel -Recurse -File | Where-Object { $_.FullName -notmatch '\\\.git\\' } | ForEach-Object { $_.FullName.Substring($rel.Length + 1) })
$batchSize = 25
$totalBatches = [Math]::Ceiling($allFiles.Count / $batchSize)
$firstPush = $true
$failedFiles = @()

for ($i = 0; $i -lt $allFiles.Count; $i += $batchSize) {
    $batchNum = [int]($i / $batchSize) + 1
    $end = [Math]::Min($i + $batchSize - 1, $allFiles.Count - 1)
    $chunk = @($allFiles[$i..$end])
    Write-Host "Pushing batch $batchNum / $totalBatches ($($chunk.Count) files)..." -ForegroundColor Cyan

    git add -- $chunk
    if (git status --porcelain) {
        git commit -m "release update batch $batchNum" | Out-Null
        if ($firstPush) { git push -u origin main --force } else { git push -u origin main }

        if ($LASTEXITCODE -eq 0) {
            $firstPush = $false
        } else {
            Write-Host "Batch $batchNum me koi ek file atak rahi hai, 1-1 karke push kar rahe hain..." -ForegroundColor Yellow
            if ((git rev-list --count HEAD) -gt 1) {
                git reset --hard HEAD~1 | Out-Null
            } else {
                git update-ref -d HEAD
                git rm -rf --cached . | Out-Null
            }

            foreach ($singleFile in $chunk) {
                git add -- "$singleFile"
                if (git status --porcelain) {
                    git commit -m "add $singleFile" | Out-Null
                    if ($firstPush) { git push -u origin main --force } else { git push -u origin main }
                    if ($LASTEXITCODE -eq 0) {
                        $firstPush = $false
                    } else {
                        Write-Host "BLOCKED FILE: $singleFile" -ForegroundColor Red
                        if ((git rev-list --count HEAD) -gt 1) {
                            git reset --hard HEAD~1 | Out-Null
                        } else {
                            git update-ref -d HEAD
                            git rm -rf --cached . | Out-Null
                        }
                        $failedFiles += $singleFile
                    }
                }
            }
        }
    }
}

Set-Location $src
if ($failedFiles.Count -eq 0) {
    Write-Host "DONE! Dono repos (clean + locked release) poori tarah update ho gaye!" -ForegroundColor Green
} else {
    Write-Host "Baaki sab files push ho gayi! Sirf yeh files GitHub ne block ki:" -ForegroundColor Yellow
    $failedFiles | ForEach-Object { Write-Host "  -> $_" -ForegroundColor Red }
}

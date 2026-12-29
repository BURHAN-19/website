# =============================================================================
# The Ambassadors of Knowledge — First Admin Account Setup (PowerShell)
# Zero hardcoded passwords. Uses salted PBKDF2-SHA256 (compatible with Node.js).
# =============================================================================
param(
    [string]$Username,
    [string]$Email,
    [string]$Name,
    [string]$Role = "Super Administrator",
    [string]$Password
)

$ErrorActionPreference = "Stop"
$rootDir = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $rootDir ".env"

# Load minimal .env keys (DATA_DIR, PBKDF2_ITERATIONS)
$dataDirRel = ".\data"
$iterations = 210000
$allowedAdminEmails = @()
if (Test-Path $envPath) {
    Get-Content $envPath | ForEach-Object {
        $line = $_.Trim()
        if (-not $line -or $line.StartsWith("#")) { return }
        $idx = $line.IndexOf("=")
        if ($idx -lt 1) { return }
        $k = $line.Substring(0, $idx).Trim()
        $v = $line.Substring($idx + 1).Trim().Trim('"').Trim("'")
        if ($k -eq "DATA_DIR" -and $v) { $dataDirRel = $v }
        if ($k -eq "PBKDF2_ITERATIONS" -and $v -match '^\d+$') { $iterations = [Math]::Max(100000, [int]$v) }
        if ($k -eq "ALLOWED_ADMIN_EMAILS" -and $v) {
            $allowedAdminEmails = @($v -split "," | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ })
        }
    }
}

$dataDir = if ([System.IO.Path]::IsPathRooted($dataDirRel)) { $dataDirRel } else { Join-Path $rootDir $dataDirRel }
if (-not (Test-Path $dataDir)) {
    New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
}
$usersPath = Join-Path $dataDir "users.json"

Write-Host "`n=== The Ambassadors of Knowledge - Admin Account Setup ===" -ForegroundColor Cyan

if (-not $Username) { $Username = (Read-Host "Admin username (e.g. principal)").Trim() }
if (-not $Email)    { $Email    = (Read-Host "Admin email (e.g. principal@aokschool.online)").Trim() }
if (-not $Name)     { $Name     = (Read-Host "Full display name").Trim() }

$Username = $Username.ToLower()
$Email = $Email.ToLower()

if ($Username -notmatch '^[a-z0-9._-]{3,40}$') {
    throw "Username must be 3-40 characters (letters, numbers, ., _, -)."
}
if ($Email -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$') {
    throw "A valid email address is required."
}
if ($allowedAdminEmails.Count -gt 0 -and ($allowedAdminEmails -notcontains $Email)) {
    throw "Email '$Email' is not in ALLOWED_ADMIN_EMAILS in .env."
}
if (-not $Name) {
    throw "Display name is required."
}

if (-not $Password) {
    $sec1 = Read-Host "Password (min 10 chars, upper, lower, digit, symbol)" -AsSecureString
    $sec2 = Read-Host "Confirm password" -AsSecureString
    $b1 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec1)
    $b2 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec2)
    try {
        $p1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b1)
        $p2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b2)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b1)
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b2)
    }
    if ($p1 -ne $p2) { throw "Passwords do not match." }
    $Password = $p1
}

# Password policy validation
if ($Password.Length -lt 10 -or $Password.Length -gt 128) { throw "Password must be 10-128 characters." }
if ($Password -cnotmatch '[a-z]') { throw "Password must contain at least one lowercase letter." }
if ($Password -cnotmatch '[A-Z]') { throw "Password must contain at least one uppercase letter." }
if ($Password -notmatch '[0-9]')  { throw "Password must contain at least one number." }
if ($Password -notmatch '[^A-Za-z0-9]') { throw "Password must contain at least one special character." }

# Load existing users
$users = @()
if (Test-Path $usersPath) {
    $raw = Get-Content $usersPath -Raw
    if ($raw -and $raw.Trim()) {
        $parsed = $raw | ConvertFrom-Json
        if ($parsed -is [System.Array]) { $users = @($parsed) }
        elseif ($parsed) { $users = @($parsed) }
    }
}

foreach ($u in $users) {
    if ($u.username -eq $Username -or $u.email -eq $Email) {
        throw "Account with username '$Username' or email '$Email' already exists."
    }
}

# Hash with PBKDF2-SHA256
$salt = New-Object byte[] 16
$rng = [System.Security.Cryptography.RNGCryptoServiceProvider]::Create()
$rng.GetBytes($salt)
$kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($Password, $salt, $iterations, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
$derived = $kdf.GetBytes(32)
$saltHex = ($salt | ForEach-Object { $_.ToString("x2") }) -join ""
$hashHex = ($derived | ForEach-Object { $_.ToString("x2") }) -join ""
$passwordHash = "pbkdf2_sha256`$$iterations`$$saltHex`$$hashHex"

$idBytes = New-Object byte[] 8
$rng.GetBytes($idBytes)
$userId = "usr_" + (($idBytes | ForEach-Object { $_.ToString("x2") }) -join "")
$now = [DateTime]::UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")

$newUser = [PSCustomObject]@{
    id                = $userId
    username          = $Username
    email             = $Email
    name              = $Name
    role              = $Role
    badge             = "Admin"
    avatar            = "/assets/images/principal.jpg"
    passwordHash      = $passwordHash
    createdAt         = $now
    updatedAt         = $now
    passwordChangedAt = $now
}

$users += $newUser
$json = ConvertTo-Json -InputObject $users -Depth 5
if ($users.Count -eq 1 -and -not $json.TrimStart().StartsWith("[")) {
    $json = "[" + $json + "]"
}
[System.IO.File]::WriteAllText($usersPath, $json, [System.Text.Encoding]::UTF8)

Write-Host "`nSuccess! Admin account '$Username' created in $usersPath" -ForegroundColor Green
Write-Host "Password stored ONLY as a salted PBKDF2-SHA256 hash ($iterations iterations)." -ForegroundColor Gray

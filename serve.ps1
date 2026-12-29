# =============================================================================
# The Ambassadors of Knowledge — Hardened Local HTTP Server (PowerShell 5.1+)
# Full parity with Node.js server.js: PBKDF2-SHA256 auth, HttpOnly/SameSite=Strict
# HMAC-signed session cookies, server-side guards, CSRF protection, rate limiting,
# strict validation, XSS sanitization, magic-byte image uploads, and CSP headers.
# =============================================================================
param(
    [int]$Port = 0
)

$ErrorActionPreference = "Stop"
$script:RootDir = $PSScriptRoot

# 1. Load .env configuration
$script:Config = @{
    PORT                        = 3000
    NODE_ENV                    = "development"
    SESSION_SECRET              = ""
    SESSION_TTL_HOURS           = 8
    SESSION_REMEMBER_DAYS       = 7
    COOKIE_SECURE               = "auto"
    RATE_LIMIT_MAX_ATTEMPTS     = 5
    RATE_LIMIT_WINDOW_MINUTES   = 15
    RATE_LIMIT_LOCKOUT_MINUTES  = 15
    INQUIRY_RATE_LIMIT_PER_HOUR = 10
    PBKDF2_ITERATIONS           = 210000
    ALLOWED_ORIGINS             = ""
    ALLOWED_ADMIN_EMAILS        = ""
    DATA_DIR                    = ".\data"
    UPLOAD_DIR                  = ".\uploads"
    MAX_UPLOAD_MB               = 5
}

$envFile = Join-Path $script:RootDir ".env"
if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object {
        $line = $_.Trim()
        if (-not $line -or $line.StartsWith("#")) { return }
        $idx = $line.IndexOf("=")
        if ($idx -lt 1) { return }
        $k = $line.Substring(0, $idx).Trim()
        $v = $line.Substring($idx + 1).Trim()
        if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
            if ($v.Length -ge 2) { $v = $v.Substring(1, $v.Length - 2) }
        }
        $envVal = [Environment]::GetEnvironmentVariable($k)
        if ($null -ne $envVal -and $envVal -ne "") { $script:Config[$k] = $envVal }
        else { $script:Config[$k] = $v }
    }
}

if ($Port -gt 0) { $script:Config.PORT = $Port }
else { $script:Config.PORT = [int]$script:Config.PORT }

$script:IsProd = ($script:Config.NODE_ENV -eq "production")
if (-not $script:Config.SESSION_SECRET -or $script:Config.SESSION_SECRET.Length -lt 32) {
    if ($script:IsProd) {
        throw "SESSION_SECRET must be set in .env (min 32 chars) in production."
    }
    $tmpBytes = New-Object byte[] 48
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($tmpBytes)
    $script:Config.SESSION_SECRET = ($tmpBytes | ForEach-Object { $_.ToString("x2") }) -join ""
}

$script:DataDir = if ([System.IO.Path]::IsPathRooted($script:Config.DATA_DIR)) { $script:Config.DATA_DIR } else { Join-Path $script:RootDir $script:Config.DATA_DIR }
$script:UploadDir = if ([System.IO.Path]::IsPathRooted($script:Config.UPLOAD_DIR)) { $script:Config.UPLOAD_DIR } else { Join-Path $script:RootDir $script:Config.UPLOAD_DIR }
$script:SeedPath = Join-Path $script:RootDir "server\seed.json"
$script:DbPath = Join-Path $script:DataDir "db.json"
$script:UsersPath = Join-Path $script:DataDir "users.json"
$script:SessionsPath = Join-Path $script:DataDir "sessions.json"
$script:RateLimitsPath = Join-Path $script:DataDir "rate-limits.json"
$script:AuditPath = Join-Path $script:DataDir "audit-logs.json"
$script:MaxUploadBytes = [Math]::Max(1, [int]$script:Config.MAX_UPLOAD_MB) * 1024 * 1024
$script:AllowedOrigins = @($script:Config.ALLOWED_ORIGINS -split "," | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ })
$script:AllowedAdminEmails = @($script:Config.ALLOWED_ADMIN_EMAILS -split "," | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ })

if (-not (Test-Path $script:DataDir)) { New-Item -ItemType Directory -Path $script:DataDir -Force | Out-Null }
if (-not (Test-Path $script:UploadDir)) { New-Item -ItemType Directory -Path $script:UploadDir -Force | Out-Null }

$script:SessionCookieName = "aok_session"
$script:LoginCsrfCookieName = "aok_login_csrf"
$script:Rng = [System.Security.Cryptography.RNGCryptoServiceProvider]::Create()
$script:Utf8 = New-Object System.Text.UTF8Encoding($false)

# 2. Crypto & Security Helpers
function Get-RandomHex([int]$ByteCount = 32) {
    $b = New-Object byte[] $ByteCount
    $script:Rng.GetBytes($b)
    return ($b | ForEach-Object { $_.ToString("x2") }) -join ""
}

function Get-Sha256Hex([string]$Value) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = $script:Utf8.GetBytes($Value)
        $hash = $sha.ComputeHash($bytes)
        return ($hash | ForEach-Object { $_.ToString("x2") }) -join ""
    } finally { $sha.Dispose() }
}

function Get-HmacHex([string]$Value, [string]$Secret) {
    $hmac = New-Object System.Security.Cryptography.HMACSHA256
    $hmac.Key = $script:Utf8.GetBytes($Secret)
    try {
        $hash = $hmac.ComputeHash($script:Utf8.GetBytes($Value))
        return ($hash | ForEach-Object { $_.ToString("x2") }) -join ""
    } finally { $hmac.Dispose() }
}

function Test-ConstantTimeEqual([string]$A, [string]$B) {
    if ($null -eq $A -or $null -eq $B) { return $false }
    $ba = $script:Utf8.GetBytes($A)
    $bb = $script:Utf8.GetBytes($B)
    if ($ba.Length -ne $bb.Length) { return $false }
    $diff = 0
    for ($i = 0; $i -lt $ba.Length; $i++) { $diff = $diff -bor ($ba[$i] -bxor $bb[$i]) }
    return ($diff -eq 0)
}

function ConvertFrom-Hex([string]$Hex) {
    $len = $Hex.Length
    $bytes = New-Object byte[] ($len / 2)
    for ($i = 0; $i -lt $len; $i += 2) {
        $bytes[$i / 2] = [Convert]::ToByte($Hex.Substring($i, 2), 16)
    }
    return $bytes
}

function New-PasswordHash([string]$Password) {
    $iters = [Math]::Max(100000, [int]$script:Config.PBKDF2_ITERATIONS)
    $salt = New-Object byte[] 16
    $script:Rng.GetBytes($salt)
    $kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($Password, $salt, $iters, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
    try { $derived = $kdf.GetBytes(32) } finally { $kdf.Dispose() }
    $saltHex = ($salt | ForEach-Object { $_.ToString("x2") }) -join ""
    $hashHex = ($derived | ForEach-Object { $_.ToString("x2") }) -join ""
    return "pbkdf2_sha256`$$iters`$$saltHex`$$hashHex"
}

function Test-PasswordHash([string]$Password, [string]$StoredHash) {
    if (-not $StoredHash -or -not $StoredHash.StartsWith("pbkdf2_sha256$")) { return $false }
    $parts = $StoredHash.Split("$")
    if ($parts.Length -ne 4) { return $false }
    $iters = 0
    if (-not [int]::TryParse($parts[1], [ref]$iters) -or $iters -lt 10000 -or $iters -gt 2000000) { return $false }
    $salt = ConvertFrom-Hex $parts[2]
    $expectedHex = $parts[3].ToLower()
    $kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($Password, $salt, $iters, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
    try { $actual = $kdf.GetBytes(32) } finally { $kdf.Dispose() }
    $actualHex = ($actual | ForEach-Object { $_.ToString("x2") }) -join ""
    return (Test-ConstantTimeEqual $actualHex $expectedHex)
}

$script:DummyHash = New-PasswordHash (Get-RandomHex 24)

function Test-PasswordPolicy([string]$Password) {
    if (-not $Password) { return "Password is required." }
    if ($Password.Length -lt 10) { return "Password must be at least 10 characters long." }
    if ($Password.Length -gt 128) { return "Password must be 128 characters or fewer." }
    if ($Password -cnotmatch '[a-z]') { return "Password must include at least one lowercase letter." }
    if ($Password -cnotmatch '[A-Z]') { return "Password must include at least one uppercase letter." }
    if ($Password -notmatch '[0-9]') { return "Password must include at least one number." }
    if ($Password -notmatch '[^A-Za-z0-9]') { return "Password must include at least one special character." }
    return $null
}

function Remove-Html([object]$Value, [int]$MaxLen = 2000) {
    if ($null -eq $Value) { return "" }
    $s = [string]$Value
    $s = [regex]::Replace($s, '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '')
    $s = [regex]::Replace($s, '(?is)<script\b[^>]*>.*?</script>', '')
    $s = [regex]::Replace($s, '(?is)<style\b[^>]*>.*?</style>', '')
    $s = [regex]::Replace($s, '<[^>]+>', '')
    $s = $s.Trim()
    if ($s.Length -gt $MaxLen) { $s = $s.Substring(0, $MaxLen) }
    return $s
}

function Get-SafeUrl([object]$Value) {
    if ($null -eq $Value) { return "" }
    $s = ([string]$Value).Trim()
    if (-not $s) { return "" }
    if ($s -match '[\x00-\x1F\x7F]') { return "" }
    if ($s.StartsWith("/") -and -not $s.StartsWith("//") -and -not $s.Contains("..")) { return $s }
    $uri = $null
    if ([Uri]::TryCreate($s, [UriKind]::Absolute, [ref]$uri)) {
        if ($uri.Scheme -eq "https" -or $uri.Scheme -eq "http") { return $uri.AbsoluteUri }
    }
    return ""
}

function Get-SafePubStatus([object]$Value, [string]$Fallback = "draft") {
    $s = ([string]$Value).Trim().ToLower()
    if ($s -eq "published" -or $s -eq "draft") { return $s }
    return $Fallback
}

function Test-SafeEmail([string]$Email) {
    if (-not $Email) { return $true }
    return ($Email -match '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$')
}

function Test-SafePhone([string]$Phone) {
    if (-not $Phone) { return $true }
    return ($Phone -match '^[0-9+\-\s()]{7,25}$')
}

function Test-SafeDate([string]$DateStr) {
    if (-not $DateStr) { return $true }
    return ($DateStr -match '^\d{4}-\d{2}-\d{2}$')
}

function Get-NumVal([object]$Val, [double]$Min = 0, [double]$Max = 10000000, [double]$Fallback = 0) {
    if ($null -eq $Val -or "$Val" -eq "") { return $Fallback }
    $n = 0.0
    if (-not [double]::TryParse("$Val", [ref]$n)) { return $Fallback }
    if ([double]::IsNaN($n) -or [double]::IsInfinity($n)) { return $Fallback }
    return [Math]::Round([Math]::Min($Max, [Math]::Max($Min, $n)), 2)
}

function Detect-ImageType([byte[]]$Bytes) {
    if ($null -eq $Bytes -or $Bytes.Length -lt 12) { return $null }
    if ($Bytes[0] -eq 0xFF -and $Bytes[1] -eq 0xD8 -and $Bytes[2] -eq 0xFF) {
        return @{ ext = ".jpg"; mime = "image/jpeg" }
    }
    if ($Bytes[0] -eq 0x89 -and $Bytes[1] -eq 0x50 -and $Bytes[2] -eq 0x4E -and $Bytes[3] -eq 0x47 -and
        $Bytes[4] -eq 0x0D -and $Bytes[5] -eq 0x0A -and $Bytes[6] -eq 0x1A -and $Bytes[7] -eq 0x0A) {
        return @{ ext = ".png"; mime = "image/png" }
    }
    if ($Bytes[0] -eq 0x47 -and $Bytes[1] -eq 0x49 -and $Bytes[2] -eq 0x46 -and $Bytes[3] -eq 0x38 -and
        ($Bytes[4] -eq 0x37 -or $Bytes[4] -eq 0x39) -and $Bytes[5] -eq 0x61) {
        return @{ ext = ".gif"; mime = "image/gif" }
    }
    $riff = [System.Text.Encoding]::ASCII.GetString($Bytes, 0, 4)
    $webp = [System.Text.Encoding]::ASCII.GetString($Bytes, 8, 4)
    if ($riff -eq "RIFF" -and $webp -eq "WEBP") {
        return @{ ext = ".webp"; mime = "image/webp" }
    }
    return $null
}

function Get-EpochMs() {
    return [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
}

function Get-IsoNow() {
    return [DateTime]::UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
}

function New-ShortId([string]$Prefix) {
    return "${Prefix}_" + (Get-RandomHex 6)
}

# 3. JSON Storage Helpers
function ConvertTo-Hashtable([object]$Obj) {
    if ($null -eq $Obj) { return $null }
    if ($Obj -is [System.Collections.IDictionary]) {
        $ht = [ordered]@{}
        foreach ($k in $Obj.Keys) { $ht[$k] = ConvertTo-Hashtable $Obj[$k] }
        return $ht
    }
    if ($Obj -is [System.Collections.IEnumerable] -and -not ($Obj -is [string])) {
        $list = New-Object System.Collections.ArrayList
        foreach ($item in $Obj) { [void]$list.Add((ConvertTo-Hashtable $item)) }
        return ,$list.ToArray()
    }
    if ($Obj -is [PSCustomObject]) {
        $ht = [ordered]@{}
        foreach ($p in $Obj.PSObject.Properties) { $ht[$p.Name] = ConvertTo-Hashtable $p.Value }
        return $ht
    }
    return $Obj
}

function Read-JsonStore([string]$Path, [object]$Default) {
    try {
        if (-not (Test-Path $Path)) { return $Default }
        $raw = [System.IO.File]::ReadAllText($Path, $script:Utf8)
        if (-not $raw.Trim()) { return $Default }
        return ConvertTo-Hashtable ($raw | ConvertFrom-Json)
    } catch {
        return $Default
    }
}

function Write-JsonStore([string]$Path, [object]$Data) {
    $tmp = "$Path.$PID.$(Get-EpochMs).tmp"
    $json = ConvertTo-Json -InputObject $Data -Depth 15
    [System.IO.File]::WriteAllText($tmp, $json, $script:Utf8)
    Move-Item -Path $tmp -Destination $Path -Force
}

function Get-Seed() {
    return Read-JsonStore $script:SeedPath ([ordered]@{
        website_content = [ordered]@{}; settings = [ordered]@{}
        notices = @(); events = @(); gallery = @(); staff = @()
        inquiries = @(); students = @(); fee_records = @(); classes = @()
    })
}

function Get-Db() {
    if (-not (Test-Path $script:DbPath)) {
        $seed = Get-Seed
        Write-JsonStore $script:DbPath $seed
        return $seed
    }
    $db = Read-JsonStore $script:DbPath $null
    if (-not $db) {
        $db = Get-Seed
        Write-JsonStore $script:DbPath $db
    }
    foreach ($col in @("notices", "events", "gallery", "staff", "inquiries", "students", "fee_records", "classes")) {
        if (-not $db.Contains($col) -or $null -eq $db[$col]) { $db[$col] = @() }
        elseif (-not ($db[$col] -is [System.Array])) { $db[$col] = @($db[$col]) }
    }
    if (-not $db.Contains("website_content") -or $null -eq $db["website_content"]) { $db["website_content"] = [ordered]@{} }
    if (-not $db.Contains("settings") -or $null -eq $db["settings"]) { $db["settings"] = [ordered]@{} }
    return $db
}

function Get-Users() {
    $u = Read-JsonStore $script:UsersPath @()
    if ($null -eq $u) { return @() }
    if (-not ($u -is [System.Array])) { return @($u) }
    return $u
}

function Get-Sessions() {
    $s = Read-JsonStore $script:SessionsPath ([ordered]@{})
    if ($null -eq $s -or -not ($s -is [System.Collections.IDictionary])) { return [ordered]@{} }
    $now = Get-EpochMs
    $active = [ordered]@{}
    $dirty = $false
    foreach ($k in @($s.Keys)) {
        $sess = $s[$k]
        if ($sess -and $sess["expiresAt"] -and ([long]$sess["expiresAt"] -gt $now)) {
            $active[$k] = $sess
        } else { $dirty = $true }
    }
    if ($dirty) { Write-JsonStore $script:SessionsPath $active }
    return $active
}

function Get-RateLimits() {
    $r = Read-JsonStore $script:RateLimitsPath ([ordered]@{})
    if ($null -eq $r -or -not ($r -is [System.Collections.IDictionary])) { return [ordered]@{} }
    return $r
}

function Get-AuditLogs() {
    $a = Read-JsonStore $script:AuditPath @()
    if ($null -eq $a) { return @() }
    if (-not ($a -is [System.Array])) { return @($a) }
    return $a
}

function Add-AuditLog([string]$User, [string]$Action, [string]$Details, [string]$Ip) {
    $logs = @(Get-AuditLogs)
    $entry = [ordered]@{
        id        = New-ShortId "log"
        timestamp = Get-IsoNow
        user      = Remove-Html $User 100
        action    = Remove-Html $Action 60
        details   = Remove-Html $Details 500
        ip        = Remove-Html $Ip 80
    }
    $newLogs = @($entry) + @($logs | Select-Object -First 199)
    Write-JsonStore $script:AuditPath $newLogs
}

# 4. Request / Response Helpers
function Parse-Cookies($Request) {
    $map = @{}
    $header = $Request.Headers["Cookie"]
    if (-not $header) { return $map }
    foreach ($part in $header.Split(";")) {
        $eq = $part.IndexOf("=")
        if ($eq -lt 1) { continue }
        $k = $part.Substring(0, $eq).Trim()
        $v = $part.Substring($eq + 1).Trim()
        try { $v = [System.Net.WebUtility]::UrlDecode($v) } catch {}
        $map[$k] = $v
    }
    return $map
}

function Test-RequestHttps($Request) {
    if ($Request.IsSecureConnection) { return $true }
    $xfp = $Request.Headers["X-Forwarded-Proto"]
    if ($xfp -and ($xfp.Split(",")[0].Trim().ToLower() -eq "https")) { return $true }
    return $false
}

function Test-UseSecureCookie($Request) {
    $mode = "$($script:Config.COOKIE_SECURE)".ToLower()
    if ($mode -eq "true") { return $true }
    if ($mode -eq "false") { return $false }
    return ((Test-RequestHttps $Request) -or $script:IsProd)
}

function Add-CookieHeader($Response, [string]$Name, [string]$Value, [int]$MaxAge, [bool]$HttpOnly, [bool]$Secure, [bool]$ExpireNow = $false) {
    $enc = [System.Uri]::EscapeDataString($Value)
    $parts = @("$Name=$enc", "Path=/", "SameSite=Strict")
    if ($ExpireNow) {
        $parts += "Max-Age=0"
        $parts += "Expires=Thu, 01 Jan 1970 00:00:00 GMT"
    } elseif ($MaxAge -ge 0) {
        $parts += "Max-Age=$MaxAge"
    }
    if ($HttpOnly) { $parts += "HttpOnly" }
    if ($Secure) { $parts += "Secure" }
    $Response.AppendHeader("Set-Cookie", ($parts -join "; "))
}

function Get-ClientIp($Request) {
    $xff = $Request.Headers["X-Forwarded-For"]
    if ($xff) { return $xff.Split(",")[0].Trim() }
    if ($Request.RemoteEndPoint) { return $Request.RemoteEndPoint.Address.ToString() }
    return "unknown"
}

function Test-AllowedOrigin($Request) {
    $origin = $Request.Headers["Origin"]
    $referer = $Request.Headers["Referer"]
    $hostHdr = $Request.Headers["X-Forwarded-Host"]
    if (-not $hostHdr) { $hostHdr = $Request.Headers["Host"] }
    if ($hostHdr) { $hostHdr = $hostHdr.Split(",")[0].Trim().ToLower() }

    $candidate = if ($origin) { $origin } elseif ($referer) { $referer } else { "" }
    if (-not $candidate) { return $true }
    $uri = $null
    if (-not [Uri]::TryCreate($candidate, [UriKind]::Absolute, [ref]$uri)) { return $false }
    $originStr = ($uri.Scheme + "://" + $uri.Authority).ToLower()
    if ($script:AllowedOrigins -contains $originStr) { return $true }
    if ($hostHdr -and $uri.Authority.ToLower() -eq $hostHdr) { return $true }
    return $false
}

function Set-SecurityHeaders($Response, $Request, [bool]$IsAdminOrAuth) {
    $Response.Headers["X-Content-Type-Options"] = "nosniff"
    $Response.Headers["X-Frame-Options"] = "SAMEORIGIN"
    $Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    $Response.Headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()"
    $Response.Headers["Cross-Origin-Opener-Policy"] = "same-origin"

    if ($IsAdminOrAuth) {
        $Response.Headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"
        $Response.Headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
        $Response.Headers["Pragma"] = "no-cache"
        $Response.Headers["Expires"] = "0"
        $Response.Headers["X-Robots-Tag"] = "noindex, nofollow, noarchive"
    } else {
        $Response.Headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' https://www.google-analytics.com; frame-src 'self' https://www.google.com https://maps.google.com; frame-ancestors 'self'; object-src 'none'; base-uri 'self'"
    }

    if (Test-RequestHttps $Request) {
        $Response.Headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    }
}

function Send-Json($Response, [int]$Status, [object]$Payload) {
    $json = ConvertTo-Json -InputObject $Payload -Depth 15
    $bytes = $script:Utf8.GetBytes($json)
    $Response.StatusCode = $Status
    $Response.ContentType = "application/json; charset=utf-8"
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
}

function Send-Redirect($Response, [string]$Location) {
    $Response.StatusCode = 302
    $Response.RedirectLocation = $Location
    $Response.ContentLength64 = 0
}

function Get-MimeType([string]$Ext) {
    switch ($Ext.ToLower()) {
        ".html"  { return "text/html; charset=utf-8" }
        ".css"   { return "text/css; charset=utf-8" }
        ".js"    { return "application/javascript; charset=utf-8" }
        ".json"  { return "application/json; charset=utf-8" }
        ".png"   { return "image/png" }
        ".jpg"   { return "image/jpeg" }
        ".jpeg"  { return "image/jpeg" }
        ".gif"   { return "image/gif" }
        ".webp"  { return "image/webp" }
        ".svg"   { return "image/svg+xml" }
        ".ico"   { return "image/x-icon" }
        ".xml"   { return "application/xml; charset=utf-8" }
        ".txt"   { return "text/plain; charset=utf-8" }
        ".woff2" { return "font/woff2" }
        default  { return "application/octet-stream" }
    }
}

function Send-File($Response, [string]$FilePath, [string]$ContentType = "") {
    $bytes = [System.IO.File]::ReadAllBytes($FilePath)
    $Response.StatusCode = 200
    $Response.ContentType = if ($ContentType) { $ContentType } else { Get-MimeType ([System.IO.Path]::GetExtension($FilePath)) }
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
}

function Read-JsonBody($Request, [int]$MaxBytes = 1048576) {
    $ms = New-Object System.IO.MemoryStream
    $buf = New-Object byte[] 8192
    $total = 0
    try {
        while (($read = $Request.InputStream.Read($buf, 0, $buf.Length)) -gt 0) {
            $total += $read
            if ($total -gt $MaxBytes) { throw "PAYLOAD_TOO_LARGE" }
            $ms.Write($buf, 0, $read)
        }
        $raw = $script:Utf8.GetString($ms.ToArray())
        if (-not $raw.Trim()) { return [ordered]@{} }
        return ConvertTo-Hashtable ($raw | ConvertFrom-Json)
    } finally {
        $ms.Dispose()
    }
}

# 5. Auth, Session, Rate Limiting
function Get-AuthSession($Request) {
    $cookies = Parse-Cookies $Request
    $val = $cookies[$script:SessionCookieName]
    if (-not $val) { return $null }
    $dot = $val.IndexOf(".")
    if ($dot -le 0) { return $null }
    $rawToken = $val.Substring(0, $dot)
    $sig = $val.Substring($dot + 1)
    if ($rawToken -notmatch '^[a-f0-9]{64}$' -or $sig -notmatch '^[a-f0-9]{64}$') { return $null }
    $expected = Get-HmacHex $rawToken $script:Config.SESSION_SECRET
    if (-not (Test-ConstantTimeEqual $sig $expected)) { return $null }
    $sessionKey = Get-Sha256Hex $rawToken
    $sessions = Get-Sessions
    if (-not $sessions.Contains($sessionKey)) { return $null }
    $sess = $sessions[$sessionKey]
    if (-not $sess -or ([long]$sess["expiresAt"] -le (Get-EpochMs))) { return $null }
    $user = @(Get-Users) | Where-Object { $_["id"] -eq $sess["userId"] } | Select-Object -First 1
    if (-not $user) { return $null }
    return @{ sessionKey = $sessionKey; session = $sess; user = $user }
}

function New-AuthSession($Request, $Response, $User, [bool]$RememberMe) {
    $rawToken = Get-RandomHex 32
    $sessionKey = Get-Sha256Hex $rawToken
    $csrfToken = Get-RandomHex 24
    $ttlSec = if ($RememberMe) { [int]$script:Config.SESSION_REMEMBER_DAYS * 86400 } else { [int]$script:Config.SESSION_TTL_HOURS * 3600 }
    $now = Get-EpochMs
    $sessions = Get-Sessions
    $sessions[$sessionKey] = [ordered]@{
        userId     = $User["id"]
        csrfToken  = $csrfToken
        createdAt  = $now
        lastSeenAt = $now
        expiresAt  = $now + ([long]$ttlSec * 1000)
        ip         = Get-ClientIp $Request
        userAgent  = Remove-Html $Request.Headers["User-Agent"] 200
    }
    Write-JsonStore $script:SessionsPath $sessions
    $sig = Get-HmacHex $rawToken $script:Config.SESSION_SECRET
    $cookieVal = "$rawToken.$sig"
    Add-CookieHeader $Response $script:SessionCookieName $cookieVal $ttlSec $true (Test-UseSecureCookie $Request) $false
    return @{ sessionKey = $sessionKey; csrfToken = $csrfToken }
}

function Clear-AuthCookie($Request, $Response) {
    Add-CookieHeader $Response $script:SessionCookieName "" 0 $true (Test-UseSecureCookie $Request) $true
}

function Get-SafeUser($User) {
    return [ordered]@{
        id                = $User["id"]
        username          = $User["username"]
        email             = $User["email"]
        name              = $User["name"]
        role              = $User["role"]
        badge             = if ($User["badge"]) { $User["badge"] } else { "Admin" }
        avatar            = if ($User["avatar"]) { $User["avatar"] } else { "/assets/images/principal.jpg" }
        passwordChangedAt = $User["passwordChangedAt"]
    }
}

function Test-CsrfRequest($Request, $Response, $Session) {
    if (-not (Test-AllowedOrigin $Request)) {
        Send-Json $Response 403 ([ordered]@{ error = "Cross-origin request blocked." })
        return $false
    }
    $hdr = $Request.Headers["X-CSRF-Token"]
    if (-not $hdr -or -not (Test-ConstantTimeEqual $hdr $Session["csrfToken"])) {
        Send-Json $Response 403 ([ordered]@{ error = "Invalid or missing CSRF token." })
        return $false
    }
    return $true
}

function Test-RateLimit([string]$Key, [int]$MaxAttempts, [long]$WindowMs, [long]$LockMs) {
    $limits = Get-RateLimits
    $now = Get-EpochMs
    if (-not $limits.Contains($Key)) { return @{ allowed = $true; retry = 0 } }
    $entry = $limits[$Key]
    if ($entry["lockedUntil"] -and ([long]$entry["lockedUntil"] -gt $now)) {
        return @{ allowed = $false; retry = [int][Math]::Ceiling(([long]$entry["lockedUntil"] - $now) / 1000.0) }
    }
    if (($now - [long]$entry["firstAttemptAt"]) -gt $WindowMs) {
        $limits.Remove($Key)
        Write-JsonStore $script:RateLimitsPath $limits
        return @{ allowed = $true; retry = 0 }
    }
    if ([int]$entry["count"] -ge $MaxAttempts) {
        $entry["lockedUntil"] = $now + $LockMs
        $limits[$Key] = $entry
        Write-JsonStore $script:RateLimitsPath $limits
        return @{ allowed = $false; retry = [int][Math]::Ceiling($LockMs / 1000.0) }
    }
    return @{ allowed = $true; retry = 0 }
}

function Add-RateFailure([string]$Key, [int]$MaxAttempts, [long]$WindowMs, [long]$LockMs) {
    $limits = Get-RateLimits
    $now = Get-EpochMs
    if (-not $limits.Contains($Key) -or (($now - [long]$limits[$Key]["firstAttemptAt"]) -gt $WindowMs)) {
        $limits[$Key] = [ordered]@{ count = 1; firstAttemptAt = $now; lockedUntil = 0 }
    } else {
        $c = [int]$limits[$Key]["count"] + 1
        $limits[$Key]["count"] = $c
        if ($c -ge $MaxAttempts) { $limits[$Key]["lockedUntil"] = $now + $LockMs }
    }
    Write-JsonStore $script:RateLimitsPath $limits
}

function Clear-RateFailure([string]$Key) {
    $limits = Get-RateLimits
    if ($limits.Contains($Key)) {
        $limits.Remove($Key)
        Write-JsonStore $script:RateLimitsPath $limits
    }
}

function Get-StatsPayload($Db) {
    $countPub = {
        param($Arr)
        $list = @($Arr)
        $pub = @($list | Where-Object { $_["status"] -eq "published" }).Count
        return [ordered]@{ total = $list.Count; published = $pub; draft = ($list.Count - $pub) }
    }
    $inqs = @($Db["inquiries"])
    $fees = @($Db["fee_records"])
    $billed = 0.0; $collected = 0.0
    foreach ($r in $fees) {
        $amt = Get-NumVal $r["netPayable"] 0 10000000 0
        $billed += $amt
        if ($r["status"] -eq "paid") { $collected += $amt }
    }
    $rate = if ($billed -gt 0) { [int][Math]::Round(($collected / $billed) * 100) } else { 0 }
    return [ordered]@{
        announcements = & $countPub $Db["notices"]
        events        = & $countPub $Db["events"]
        gallery       = & $countPub $Db["gallery"]
        faculty       = & $countPub $Db["staff"]
        inquiries     = [ordered]@{
            total = $inqs.Count
            new   = @($inqs | Where-Object { $_["status"] -eq "new" }).Count
        }
        students      = [ordered]@{ total = @($Db["students"]).Count }
        fees          = [ordered]@{ totalBilled = $billed; totalCollected = $collected; recoveryRate = $rate }
    }
}

function Get-PublicContentPayload($Db) {
    $wc = $Db["website_content"]
    $pubOnly = { param($Arr) return @(@($Arr) | Where-Object { $_["status"] -eq "published" }) }
    $evts = @(& $pubOnly $Db["events"] | Sort-Object { $_["eventDate"] })
    return [ordered]@{
        general    = if ($wc["general"]) { $wc["general"] } else { [ordered]@{} }
        hero       = if ($wc["hero"]) { $wc["hero"] } else { [ordered]@{} }
        leadership = if ($wc["leadership"]) { $wc["leadership"] } else { [ordered]@{} }
        fees       = if ($wc["fees"]) { $wc["fees"] } else { [ordered]@{} }
        about      = if ($wc["about"]) { $wc["about"] } else { [ordered]@{} }
        notices    = @(& $pubOnly $Db["notices"])
        events     = @($evts)
        gallery    = @(& $pubOnly $Db["gallery"])
        faculty    = @(& $pubOnly $Db["staff"])
    }
}

function Validate-Entity([string]$Col, [System.Collections.IDictionary]$Body) {
    switch ($Col) {
        "notices" {
            $title = Remove-Html $Body["title"] 160
            $content = Remove-Html $Body["content"] 2000
            if (-not $title -or -not $content) { return @{ error = "Title and content are required." } }
            $prio = "$($Body['priority'])"
            if (@("Normal", "High", "Urgent") -notcontains $prio) { $prio = "Normal" }
            $pd = if ($Body["publishDate"]) { Remove-Html $Body["publishDate"] 20 } else { [DateTime]::UtcNow.ToString("yyyy-MM-dd") }
            if (-not (Test-SafeDate $pd)) { return @{ error = "Invalid publish date format." } }
            return @{ data = [ordered]@{
                title = $title; category = Remove-Html $(if($Body["category"]){$Body["category"]}else{"General"}) 60
                priority = $prio; publishDate = $pd
                targetAudience = Remove-Html $(if($Body["targetAudience"]){$Body["targetAudience"]}else{"All Parents & Students"}) 120
                content = $content; image = Get-SafeUrl $Body["image"]
                status = Get-SafePubStatus $Body["status"] "draft"; updatedAt = Get-IsoNow
            }}
        }
        "events" {
            $title = Remove-Html $Body["title"] 160
            if (-not $title) { return @{ error = "Event title is required." } }
            $ed = if ($Body["eventDate"]) { Remove-Html $Body["eventDate"] 20 } else { [DateTime]::UtcNow.ToString("yyyy-MM-dd") }
            if (-not (Test-SafeDate $ed)) { return @{ error = "Invalid event date format." } }
            return @{ data = [ordered]@{
                title = $title; category = Remove-Html $(if($Body["category"]){$Body["category"]}else{"Event"}) 60
                eventDate = $ed; eventTime = Remove-Html $Body["eventTime"] 60
                location = Remove-Html $(if($Body["location"]){$Body["location"]}else{"AOK Main Campus, Islamabad"}) 160
                description = Remove-Html $Body["description"] 2000
                image = Get-SafeUrl $Body["image"]
                status = Get-SafePubStatus $Body["status"] "draft"; updatedAt = Get-IsoNow
            }}
        }
        "gallery" {
            $title = Remove-Html $Body["title"] 140
            $img = Get-SafeUrl $Body["image"]
            if (-not $title) { return @{ error = "Gallery title is required." } }
            if (-not $img) { return @{ error = "A valid image URL or uploaded image is required." } }
            $dt = if ($Body["date"]) { Remove-Html $Body["date"] 20 } else { [DateTime]::UtcNow.ToString("yyyy-MM-dd") }
            if (-not (Test-SafeDate $dt)) { return @{ error = "Invalid date format." } }
            return @{ data = [ordered]@{
                title = $title; category = Remove-Html $(if($Body["category"]){$Body["category"]}else{"Campus Life"}) 60
                image = $img; caption = Remove-Html $Body["caption"] 600
                date = $dt; status = Get-SafePubStatus $Body["status"] "draft"; updatedAt = Get-IsoNow
            }}
        }
        "staff" {
            $name = Remove-Html $Body["name"] 120
            $desig = Remove-Html $Body["designation"] 120
            if (-not $name -or -not $desig) { return @{ error = "Name and designation are required." } }
            $email = (Remove-Html $Body["email"] 150).ToLower()
            if (-not (Test-SafeEmail $email)) { return @{ error = "Invalid email address." } }
            $phone = Remove-Html $Body["phone"] 30
            if (-not (Test-SafePhone $phone)) { return @{ error = "Invalid phone number." } }
            $jd = if ($Body["joiningDate"]) { Remove-Html $Body["joiningDate"] 20 } else { [DateTime]::UtcNow.ToString("yyyy-MM-dd") }
            if (-not (Test-SafeDate $jd)) { return @{ error = "Invalid joining date." } }
            return @{ data = [ordered]@{
                name = $name; designation = $desig
                qualification = Remove-Html $Body["qualification"] 120
                department = Remove-Html $(if($Body["department"]){$Body["department"]}else{"General"}) 100
                phone = $phone; email = $email
                bio = Remove-Html $Body["bio"] 600
                photo = Get-SafeUrl $Body["photo"]
                joiningDate = $jd
                status = Get-SafePubStatus $Body["status"] "published"; updatedAt = Get-IsoNow
            }}
        }
        "students" {
            $fn = Remove-Html $Body["fullName"] 120
            $fa = Remove-Html $Body["fatherName"] 120
            $ph = Remove-Html $Body["phone"] 30
            if (-not $fn -or -not $fa -or -not $ph -or -not (Test-SafePhone $ph)) {
                return @{ error = "Student name, father name, and valid phone are required." }
            }
            $gender = "$($Body['gender'])"
            if (@("Male", "Female", "Other") -notcontains $gender) { $gender = "Male" }
            $fs = "$($Body['feeStatus'])"
            if (@("paid", "unpaid", "overdue") -notcontains $fs) { $fs = "unpaid" }
            return @{ data = [ordered]@{
                rollNo = Remove-Html $Body["rollNo"] 40
                fullName = $fn; fatherName = $fa; gender = $gender
                grade = Remove-Html $(if($Body["grade"]){$Body["grade"]}else{"Playgroup"}) 60
                section = Remove-Html $(if($Body["section"]){$Body["section"]}else{"A"}) 10
                dob = Remove-Html $Body["dob"] 20; phone = $ph
                address = Remove-Html $Body["address"] 300
                monthlyFee = Get-NumVal $Body["monthlyFee"] 0 500000 1500
                bloodGroup = Remove-Html $(if($Body["bloodGroup"]){$Body["bloodGroup"]}else{"O+"}) 10
                feeStatus = $fs
                admissionDate = if ($Body["admissionDate"]) { Remove-Html $Body["admissionDate"] 20 } else { [DateTime]::UtcNow.ToString("yyyy-MM-dd") }
                updatedAt = Get-IsoNow
            }}
        }
        "inquiries" {
            $st = "$($Body['status'])"
            if (@("new", "contacted", "interview_scheduled", "admitted", "declined") -notcontains $st) { $st = "new" }
            return @{ data = [ordered]@{ status = $st; notes = Remove-Html $Body["notes"] 1000; updatedAt = Get-IsoNow } }
        }
    }
    return @{ error = "Unsupported collection." }
}

$script:BlockedPrefixes = @(
    "/private", "/data", "/server", "/scripts", "/lib",
    "/.env", "/.git", "/package.json", "/serve.ps1",
    "/push.ps1", "/vercel.json", "/server.js", "/readme.md"
)

# 6. Start HttpListener
$prefix = "http://localhost:$($script:Config.PORT)/"
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($prefix)

try {
    $listener.Start()
    $uCount = @(Get-Users).Count
    Write-Host "`n========================================================" -ForegroundColor Cyan
    Write-Host " The Ambassadors of Knowledge - HARDENED Local Server" -ForegroundColor Green
    Write-Host " Public Website:  http://localhost:$($script:Config.PORT)/" -ForegroundColor Yellow
    Write-Host " Admin Login:     http://localhost:$($script:Config.PORT)/admin/login" -ForegroundColor Yellow
    Write-Host " Admin Accounts:  $uCount configured" -ForegroundColor Yellow
    if ($uCount -eq 0) {
        Write-Host " [!] No admin account yet. Run: .\scripts\create-admin.ps1" -ForegroundColor Red
    }
    Write-Host " Press Ctrl+C in this window to stop the server." -ForegroundColor Gray
    Write-Host "========================================================`n" -ForegroundColor Cyan

    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response
        try {
            $pathname = [System.Net.WebUtility]::UrlDecode($req.Url.LocalPath)
            $lowerPath = $pathname.ToLower()
            $method = $req.HttpMethod.ToUpper()

            $isAdminOrAuth = ($lowerPath -eq "/admin") -or $lowerPath.StartsWith("/admin/") -or $lowerPath.StartsWith("/api/admin") -or $lowerPath.StartsWith("/api/auth")
            Set-SecurityHeaders $res $req $isAdminOrAuth

            # Block traversal & sensitive paths
            if ($pathname.Contains("..") -or $pathname.Contains("\") -or $pathname.Contains([char]0)) {
                Send-Json $res 403 ([ordered]@{ error = "Forbidden" }); continue
            }
            $isBlocked = $false
            foreach ($bp in $script:BlockedPrefixes) {
                if ($lowerPath -eq $bp -or $lowerPath.StartsWith("$bp/") -or $lowerPath.StartsWith("$bp.")) {
                    $isBlocked = $true; break
                }
            }
            if ($isBlocked) {
                Send-Json $res 403 ([ordered]@{ error = "Forbidden" }); continue
            }

            $ip = Get-ClientIp $req

            # ------------------ AUTH ROUTES ------------------
            if ($pathname -eq "/api/auth/csrf" -and $method -eq "GET") {
                $csrf = Get-RandomHex 24
                Add-CookieHeader $res $script:LoginCsrfCookieName $csrf 3600 $false (Test-UseSecureCookie $req) $false
                Send-Json $res 200 ([ordered]@{ csrfToken = $csrf }); continue
            }

            if ($pathname -eq "/api/auth/me" -and $method -eq "GET") {
                $ctx = Get-AuthSession $req
                if (-not $ctx) { Send-Json $res 401 ([ordered]@{ error = "Authentication required." }); continue }
                Send-Json $res 200 ([ordered]@{ authenticated = $true; user = Get-SafeUser $ctx.user; csrfToken = $ctx.session["csrfToken"] }); continue
            }

            if ($pathname -eq "/api/auth/login" -and $method -eq "POST") {
                if (-not (Test-AllowedOrigin $req)) {
                    Send-Json $res 403 ([ordered]@{ error = "Cross-origin login blocked." }); continue
                }
                $cookies = Parse-Cookies $req
                $cCsrf = $cookies[$script:LoginCsrfCookieName]
                $hCsrf = $req.Headers["X-CSRF-Token"]
                if (-not $cCsrf -or -not $hCsrf -or -not (Test-ConstantTimeEqual $cCsrf $hCsrf)) {
                    Send-Json $res 403 ([ordered]@{ error = "Invalid security token. Please refresh and try again." }); continue
                }

                $body = Read-JsonBody $req 16384
                $identifier = (Remove-Html $(if ($body["username"]) { $body["username"] } else { $body["email"] }) 150).ToLower()
                $password = if ($null -ne $body["password"]) { [string]$body["password"] } else { "" }
                $rememberMe = [bool]$body["rememberMe"]

                $maxAtt = [Math]::Max(1, [int]$script:Config.RATE_LIMIT_MAX_ATTEMPTS)
                $winMs = [long]([int]$script:Config.RATE_LIMIT_WINDOW_MINUTES) * 60000
                $lockMs = [long]([int]$script:Config.RATE_LIMIT_LOCKOUT_MINUTES) * 60000
                $ipKey = "login_ip:$ip"
                $userKey = "login_user:${ip}:${identifier}"

                $ipLim = Test-RateLimit $ipKey ($maxAtt * 2) $winMs $lockMs
                if (-not $ipLim.allowed) {
                    $res.Headers["Retry-After"] = "$($ipLim.retry)"
                    Send-Json $res 429 ([ordered]@{ error = "Too many failed login attempts. Try again later."; retryAfterSeconds = $ipLim.retry }); continue
                }
                $uLim = Test-RateLimit $userKey $maxAtt $winMs $lockMs
                if (-not $uLim.allowed) {
                    $res.Headers["Retry-After"] = "$($uLim.retry)"
                    Send-Json $res 429 ([ordered]@{ error = "Account temporarily locked due to repeated failures."; retryAfterSeconds = $uLim.retry }); continue
                }

                $users = @(Get-Users)
                if ($users.Count -eq 0) {
                    Send-Json $res 503 ([ordered]@{ error = "No administrator account exists yet. Run scripts/create-admin.ps1 to create the first admin." }); continue
                }

                $user = $users | Where-Object { $_["username"] -eq $identifier -or $_["email"] -eq $identifier } | Select-Object -First 1
                $emailAllowed = ($script:AllowedAdminEmails.Count -eq 0) -or ($null -ne $user -and ($script:AllowedAdminEmails -contains ([string]$user["email"]).ToLower()))
                $hashCheck = if ($user) { [string]$user["passwordHash"] } else { $script:DummyHash }
                $valid = (Test-PasswordHash $password $hashCheck) -and ($null -ne $user) -and $emailAllowed

                if (-not $valid) {
                    Add-RateFailure $ipKey ($maxAtt * 2) $winMs $lockMs
                    if ($identifier) { Add-RateFailure $userKey $maxAtt $winMs $lockMs }
                    Add-AuditLog $identifier "AUTH_LOGIN_FAILED" "Failed login attempt from IP $ip." $ip
                    Send-Json $res 401 ([ordered]@{ error = "Invalid username/email or password." }); continue
                }

                Clear-RateFailure $ipKey
                Clear-RateFailure $userKey
                $sess = New-AuthSession $req $res $user $rememberMe
                Add-AuditLog $user["name"] "AUTH_LOGIN" "Signed in successfully ($($user['username']))." $ip
                Send-Json $res 200 ([ordered]@{ success = $true; user = Get-SafeUser $user; csrfToken = $sess.csrfToken }); continue
            }

            if ($pathname -eq "/api/auth/logout" -and $method -eq "POST") {
                $ctx = Get-AuthSession $req
                if ($ctx) {
                    if (-not (Test-CsrfRequest $req $res $ctx.session)) { continue }
                    $sessions = Get-Sessions
                    $sessions.Remove($ctx.sessionKey)
                    Write-JsonStore $script:SessionsPath $sessions
                    Add-AuditLog $ctx.user["name"] "AUTH_LOGOUT" "Signed out and invalidated session." $ip
                }
                Clear-AuthCookie $req $res
                Send-Json $res 200 ([ordered]@{ success = $true }); continue
            }

            if ($pathname -eq "/api/auth/change-password" -and $method -eq "POST") {
                $ctx = Get-AuthSession $req
                if (-not $ctx) { Send-Json $res 401 ([ordered]@{ error = "Authentication required." }); continue }
                if (-not (Test-CsrfRequest $req $res $ctx.session)) { continue }

                $body = Read-JsonBody $req 16384
                $curPwd = [string]$body["currentPassword"]
                $newPwd = [string]$body["newPassword"]
                $cnfPwd = if ($body.Contains("confirmPassword")) { [string]$body["confirmPassword"] } else { $newPwd }

                if (-not (Test-PasswordHash $curPwd $ctx.user["passwordHash"])) {
                    Send-Json $res 400 ([ordered]@{ error = "Current password is incorrect." }); continue
                }
                if ($newPwd -ne $cnfPwd) {
                    Send-Json $res 400 ([ordered]@{ error = "New passwords do not match." }); continue
                }
                if ($newPwd -eq $curPwd) {
                    Send-Json $res 400 ([ordered]@{ error = "New password must be different from your current password." }); continue
                }
                $polErr = Test-PasswordPolicy $newPwd
                if ($polErr) {
                    Send-Json $res 400 ([ordered]@{ error = $polErr }); continue
                }

                $users = @(Get-Users)
                $nowIso = Get-IsoNow
                $updatedUser = $null
                foreach ($u in $users) {
                    if ($u["id"] -eq $ctx.user["id"]) {
                        $u["passwordHash"] = New-PasswordHash $newPwd
                        $u["passwordChangedAt"] = $nowIso
                        $u["updatedAt"] = $nowIso
                        $updatedUser = $u
                    }
                }
                Write-JsonStore $script:UsersPath $users

                # Invalidate ALL existing sessions for this user, then issue fresh rotated session
                $sessions = Get-Sessions
                foreach ($sk in @($sessions.Keys)) {
                    if ($sessions[$sk]["userId"] -eq $ctx.user["id"]) { $sessions.Remove($sk) }
                }
                Write-JsonStore $script:SessionsPath $sessions
                $nextSess = New-AuthSession $req $res $updatedUser $false
                Add-AuditLog $ctx.user["name"] "SECURITY_PASSWORD_CHANGED" "Password updated and all other sessions invalidated." $ip
                Send-Json $res 200 ([ordered]@{ success = $true; csrfToken = $nextSess.csrfToken }); continue
            }

            # ------------------ PUBLIC API ROUTES ------------------
            if ($pathname -eq "/api/public/content" -and $method -eq "GET") {
                $res.Headers["Cache-Control"] = "no-cache"
                Send-Json $res 200 (Get-PublicContentPayload (Get-Db)); continue
            }

            if ($pathname -eq "/api/public/inquiries" -and $method -eq "POST") {
                $maxInq = [Math]::Max(1, [int]$script:Config.INQUIRY_RATE_LIMIT_PER_HOUR)
                $lim = Test-RateLimit "inq:$ip" $maxInq 3600000 3600000
                if (-not $lim.allowed) {
                    $res.Headers["Retry-After"] = "$($lim.retry)"
                    Send-Json $res 429 ([ordered]@{ error = "Too many inquiries submitted. Please try again later." }); continue
                }
                Add-RateFailure "inq:$ip" $maxInq 3600000 3600000

                $body = Read-JsonBody $req 32768
                $pName = Remove-Html $(if($body["parentName"]){$body["parentName"]}else{$body["name"]}) 120
                $sName = Remove-Html $(if($body["studentName"]){$body["studentName"]}else{"Not specified"}) 120
                $phone = Remove-Html $body["phone"] 30
                $grade = Remove-Html $(if($body["grade"]){$body["grade"]}else{"General Inquiry"}) 80
                $msg = Remove-Html $body["message"] 1500
                if (-not $pName -or $pName.Length -lt 2) { Send-Json $res 400 ([ordered]@{ error = "Please provide parent/guardian name." }); continue }
                if (-not $phone -or -not (Test-SafePhone $phone)) { Send-Json $res 400 ([ordered]@{ error = "Please provide a valid phone number." }); continue }

                $db = Get-Db
                $item = [ordered]@{
                    id = New-ShortId "inq"; parentName = $pName; studentName = $sName
                    phone = $phone; grade = $grade; message = $msg; status = "new"
                    createdAt = Get-IsoNow; notes = "Submitted via website online inquiry form."
                }
                $db["inquiries"] = @($item) + @($db["inquiries"])
                Write-JsonStore $script:DbPath $db
                Add-AuditLog $pName "INQUIRY_RECEIVED" "Public inquiry for $sName ($grade)." $ip
                Send-Json $res 201 ([ordered]@{ success = $true; id = $item["id"] }); continue
            }

            # ------------------ PROTECTED ADMIN API ROUTES ------------------
            if ($pathname.StartsWith("/api/admin/")) {
                $ctx = Get-AuthSession $req
                if (-not $ctx) { Send-Json $res 401 ([ordered]@{ error = "Authentication required." }); continue }
                if (@("POST", "PUT", "PATCH", "DELETE") -contains $method) {
                    if (-not (Test-CsrfRequest $req $res $ctx.session)) { continue }
                }

                $db = Get-Db

                if ($pathname -eq "/api/admin/stats" -and $method -eq "GET") {
                    Send-Json $res 200 (Get-StatsPayload $db); continue
                }

                if ($pathname -eq "/api/admin/bootstrap" -and $method -eq "GET") {
                    Send-Json $res 200 ([ordered]@{
                        user            = Get-SafeUser $ctx.user
                        csrfToken       = $ctx.session["csrfToken"]
                        stats           = Get-StatsPayload $db
                        website_content = $db["website_content"]
                        settings        = $db["settings"]
                        notices         = @($db["notices"])
                        events          = @($db["events"])
                        gallery         = @($db["gallery"])
                        staff           = @($db["staff"])
                        inquiries       = @($db["inquiries"])
                        students        = @($db["students"])
                        fee_records     = @($db["fee_records"])
                        classes         = @($db["classes"])
                        audit_logs      = @(Get-AuditLogs | Select-Object -First 50)
                    }); continue
                }

                if ($pathname -eq "/api/admin/audit-logs" -and $method -eq "GET") {
                    Send-Json $res 200 ([ordered]@{ items = @(Get-AuditLogs | Select-Object -First 100) }); continue
                }

                if ($pathname -eq "/api/admin/backup" -and $method -eq "GET") {
                    Add-AuditLog $ctx.user["name"] "BACKUP_EXPORTED" "Exported database backup JSON." $ip
                    $res.Headers["Content-Disposition"] = "attachment; filename=`"AOK_Backup_$([DateTime]::UtcNow.ToString('yyyy-MM-dd')).json`""
                    Send-Json $res 200 $db; continue
                }

                if ($pathname -eq "/api/admin/content") {
                    if ($method -eq "GET") { Send-Json $res 200 $db["website_content"]; continue }
                    if ($method -eq "PUT" -or $method -eq "POST") {
                        $body = Read-JsonBody $req 524288
                        $g = if ($body["general"]) { $body["general"] } else { [ordered]@{} }
                        $h = if ($body["hero"]) { $body["hero"] } else { [ordered]@{} }
                        $l = if ($body["leadership"]) { $body["leadership"] } else { [ordered]@{} }
                        $f = if ($body["fees"]) { $body["fees"] } else { [ordered]@{} }
                        $a = if ($body["about"]) { $body["about"] } else { [ordered]@{} }

                        $email = (Remove-Html $g["email"] 150).ToLower()
                        $phone = Remove-Html $g["phone"] 30
                        if (-not (Test-SafeEmail $email)) { Send-Json $res 400 ([ordered]@{ error = "Invalid official email address." }); continue }
                        if (-not (Test-SafePhone $phone)) { Send-Json $res 400 ([ordered]@{ error = "Invalid official phone number." }); continue }

                        $db["website_content"] = [ordered]@{
                            general = [ordered]@{
                                schoolName      = Remove-Html $(if($g["schoolName"]){$g["schoolName"]}else{"The Ambassadors of Knowledge"}) 140
                                shortName       = Remove-Html $(if($g["shortName"]){$g["shortName"]}else{"AOK"}) 20
                                slogan          = Remove-Html $g["slogan"] 160
                                admissionsBadge = Remove-Html $g["admissionsBadge"] 100
                                phone           = $phone
                                whatsapp        = ((Remove-Html $g["whatsapp"] 25) -replace '[^0-9]', '')
                                email           = $email
                                address         = Remove-Html $g["address"] 260
                                officeHours     = Remove-Html $g["officeHours"] 120
                                sundayStatus    = Remove-Html $g["sundayStatus"] 80
                                status          = Get-SafePubStatus $g["status"] "published"
                            }
                            hero = [ordered]@{
                                mottoTag           = Remove-Html $h["mottoTag"] 100
                                title              = Remove-Html $h["title"] 200
                                description        = Remove-Html $h["description"] 800
                                bannerImage        = Get-SafeUrl $h["bannerImage"]
                                bannerStatus       = Get-SafePubStatus $h["bannerStatus"] "published"
                                announcementText   = Remove-Html $h["announcementText"] 300
                                announcementStatus = Get-SafePubStatus $h["announcementStatus"] "published"
                                stat1Title         = Remove-Html $h["stat1Title"] 60
                                stat1Desc          = Remove-Html $h["stat1Desc"] 100
                                stat2Title         = Remove-Html $h["stat2Title"] 60
                                stat2Desc          = Remove-Html $h["stat2Desc"] 100
                                stat3Title         = Remove-Html $h["stat3Title"] 60
                                stat3Desc          = Remove-Html $h["stat3Desc"] 100
                            }
                            leadership = [ordered]@{
                                name          = Remove-Html $l["name"] 120
                                qualification = Remove-Html $l["qualification"] 100
                                role          = Remove-Html $l["role"] 100
                                organization  = Remove-Html $l["organization"] 160
                                photo         = Get-SafeUrl $l["photo"]
                                quote         = Remove-Html $l["quote"] 800
                                message       = Remove-Html $l["message"] 1500
                            }
                            fees = [ordered]@{
                                playgroup       = Get-NumVal $f["playgroup"] 0 500000 1500
                                nursery         = Get-NumVal $f["nursery"] 0 500000 1500
                                prep            = Get-NumVal $f["prep"] 0 500000 1500
                                class1          = Get-NumVal $f["class1"] 0 500000 1600
                                class2          = Get-NumVal $f["class2"] 0 500000 1800
                                class3          = Get-NumVal $f["class3"] 0 500000 1800
                                class4          = Get-NumVal $f["class4"] 0 500000 1800
                                class5          = Get-NumVal $f["class5"] 0 500000 2000
                                class6          = Get-NumVal $f["class6"] 0 500000 2200
                                class7          = Get-NumVal $f["class7"] 0 500000 2200
                                class8          = Get-NumVal $f["class8"] 0 500000 2200
                                pre9            = Get-NumVal $f["pre9"] 0 500000 2500
                                class9          = Get-NumVal $f["class9"] 0 500000 2500
                                class10         = Get-NumVal $f["class10"] 0 500000 2500
                                siblingDiscount = Get-NumVal $f["siblingDiscount"] 0 100 10
                            }
                            about = [ordered]@{
                                heritageHeadline = Remove-Html $a["heritageHeadline"] 200
                                vision           = Remove-Html $a["vision"] 1000
                                mission          = Remove-Html $a["mission"] 1000
                                coreValues       = Remove-Html $a["coreValues"] 1000
                            }
                        }
                        Write-JsonStore $script:DbPath $db
                        Add-AuditLog $ctx.user["name"] "CMS_UPDATED" "Updated website content via CMS." $ip
                        Send-Json $res 200 ([ordered]@{ success = $true; content = $db["website_content"] }); continue
                    }
                }

                if ($pathname -eq "/api/admin/content/reset" -and $method -eq "POST") {
                    $db["website_content"] = (Get-Seed)["website_content"]
                    Write-JsonStore $script:DbPath $db
                    Add-AuditLog $ctx.user["name"] "CMS_RESET" "Reset website content to defaults." $ip
                    Send-Json $res 200 ([ordered]@{ success = $true; content = $db["website_content"] }); continue
                }

                if ($pathname -eq "/api/admin/settings") {
                    if ($method -eq "GET") { Send-Json $res 200 $db["settings"]; continue }
                    if ($method -eq "PUT") {
                        $body = Read-JsonBody $req 65536
                        $email = (Remove-Html $body["email"] 150).ToLower()
                        $phone = Remove-Html $body["phone"] 30
                        if (-not (Test-SafeEmail $email)) { Send-Json $res 400 ([ordered]@{ error = "Invalid email address." }); continue }
                        if (-not (Test-SafePhone $phone)) { Send-Json $res 400 ([ordered]@{ error = "Invalid phone number." }); continue }
                        $db["settings"] = [ordered]@{
                            schoolName             = Remove-Html $body["schoolName"] 140
                            shortName              = Remove-Html $(if($body["shortName"]){$body["shortName"]}else{"AOK"}) 20
                            slogan                 = Remove-Html $body["slogan"] 160
                            phone                  = $phone
                            email                  = $email
                            campusAddress          = Remove-Html $body["campusAddress"] 260
                            principalName          = Remove-Html $body["principalName"] 120
                            principalQualification = Remove-Html $body["principalQualification"] 100
                            academicSession        = Remove-Html $body["academicSession"] 40
                            bankName               = Remove-Html $body["bankName"] 140
                            accountTitle           = Remove-Html $body["accountTitle"] 140
                            accountNumber          = Remove-Html $body["accountNumber"] 80
                            challanDueDay          = [int](Get-NumVal $body["challanDueDay"] 1 28 10)
                            lateFeeFine            = Get-NumVal $body["lateFeeFine"] 0 100000 100
                        }
                        Write-JsonStore $script:DbPath $db
                        Add-AuditLog $ctx.user["name"] "SETTINGS_UPDATED" "Updated school profile settings." $ip
                        Send-Json $res 200 ([ordered]@{ success = $true; settings = $db["settings"] }); continue
                    }
                }

                # Image upload with magic-byte verification (rejects SVG/HTML!)
                if ($pathname -eq "/api/admin/upload" -and $method -eq "POST") {
                    $body = Read-JsonBody $req ($script:MaxUploadBytes * 2)
                    $dataUrl = [string]$body["dataUrl"]
                    $m = [regex]::Match($dataUrl, '^data:(image/(?:jpeg|jpg|png|gif|webp));base64,([A-Za-z0-9+/=\s]+)$', 'IgnoreCase')
                    if (-not $m.Success) {
                        Send-Json $res 400 ([ordered]@{ error = "Unsupported file format. Only JPEG, PNG, GIF, and WebP images are allowed." }); continue
                    }
                    $b64 = ($m.Groups[2].Value -replace '\s+', '')
                    $imgBytes = [Convert]::FromBase64String($b64)
                    if ($imgBytes.Length -eq 0 -or $imgBytes.Length -gt $script:MaxUploadBytes) {
                        Send-Json $res 400 ([ordered]@{ error = "Image exceeds maximum allowed size ($($script:Config.MAX_UPLOAD_MB) MB)." }); continue
                    }
                    $detected = Detect-ImageType $imgBytes
                    if (-not $detected) {
                        Send-Json $res 400 ([ordered]@{ error = "Invalid image file signature. Upload rejected for security." }); continue
                    }
                    $fname = "img_" + (Get-RandomHex 12) + $detected.ext
                    $dest = Join-Path $script:UploadDir $fname
                    [System.IO.File]::WriteAllBytes($dest, $imgBytes)
                    Add-AuditLog $ctx.user["name"] "MEDIA_UPLOADED" "Uploaded $($detected.mime) ($fname)." $ip
                    Send-Json $res 201 ([ordered]@{ success = $true; url = "/uploads/$fname"; filename = $fname; mime = $detected.mime; size = $imgBytes.Length }); continue
                }

                # Mark fee paid
                if ($pathname -match '^/api/admin/fee_records/([a-zA-Z0-9_-]+)/pay$' -and $method -eq "POST") {
                    $fid = $Matches[1]
                    $found = $null
                    foreach ($r in $db["fee_records"]) {
                        if ($r["id"] -eq $fid) {
                            $r["status"] = "paid"
                            $r["paidDate"] = [DateTime]::UtcNow.ToString("yyyy-MM-dd")
                            $r["paymentMethod"] = "Cash (School Counter)"
                            $r["receiptNo"] = "REC-$([DateTime]::UtcNow.Year)-$(Get-Random -Minimum 1000 -Maximum 9999)"
                            $found = $r
                            if ($r["studentId"]) {
                                foreach ($s in $db["students"]) { if ($s["id"] -eq $r["studentId"]) { $s["feeStatus"] = "paid" } }
                            }
                        }
                    }
                    if (-not $found) { Send-Json $res 404 ([ordered]@{ error = "Fee record not found." }); continue }
                    Write-JsonStore $script:DbPath $db
                    Add-AuditLog $ctx.user["name"] "FEE_PAID" "Marked fee $($found['challanNo']) paid." $ip
                    Send-Json $res 200 ([ordered]@{ success = $true; item = $found }); continue
                }

                # Quick Draft / Published status toggle
                if ($pathname -match '^/api/admin/(notices|events|gallery|staff)/([a-zA-Z0-9_-]+)/status$' -and ($method -eq "PATCH" -or $method -eq "POST")) {
                    $col = $Matches[1]; $id = $Matches[2]
                    $body = Read-JsonBody $req 16384
                    $nextSt = ([string]$body["status"]).Trim().ToLower()
                    if ($nextSt -ne "draft" -and $nextSt -ne "published") {
                        Send-Json $res 400 ([ordered]@{ error = "Status must be 'draft' or 'published'." }); continue
                    }
                    $found = $null
                    foreach ($it in $db[$col]) {
                        if ($it["id"] -eq $id) { $it["status"] = $nextSt; $it["updatedAt"] = Get-IsoNow; $found = $it }
                    }
                    if (-not $found) { Send-Json $res 404 ([ordered]@{ error = "Item not found." }); continue }
                    Write-JsonStore $script:DbPath $db
                    Add-AuditLog $ctx.user["name"] "CONTENT_STATUS" "Set $col/$id status to $nextSt." $ip
                    Send-Json $res 200 ([ordered]@{ success = $true; item = $found }); continue
                }

                # Restore backup
                if ($pathname -eq "/api/admin/restore" -and $method -eq "POST") {
                    $body = Read-JsonBody $req 5242880
                    if (-not $body.Contains("notices") -or -not $body.Contains("gallery")) {
                        Send-Json $res 400 ([ordered]@{ error = "Invalid backup schema." }); continue
                    }
                    Write-JsonStore $script:DbPath $body
                    Add-AuditLog $ctx.user["name"] "BACKUP_RESTORED" "Restored database from backup JSON." $ip
                    Send-Json $res 200 ([ordered]@{ success = $true }); continue
                }

                # Collection CRUD
                if ($pathname -match '^/api/admin/(notices|events|gallery|staff|inquiries|students|fee_records|classes)(?:/([a-zA-Z0-9_-]+))?$') {
                    $col = $Matches[1]
                    $id = if ($Matches.Count -ge 3) { $Matches[2] } else { "" }

                    if ($method -eq "GET") {
                        if ($id) {
                            $f = @($db[$col]) | Where-Object { $_["id"] -eq $id } | Select-Object -First 1
                            if ($f) { Send-Json $res 200 $f } else { Send-Json $res 404 ([ordered]@{ error = "Not found." }) }
                        } else {
                            Send-Json $res 200 ([ordered]@{ items = @($db[$col]) })
                        }
                        continue
                    }

                    if ($method -eq "POST" -and -not $id) {
                        $body = Read-JsonBody $req 131072
                        if ($col -eq "fee_records") {
                            $sid = Remove-Html $body["studentId"] 60
                            $amt = Get-NumVal $body["amount"] 0 500000 0
                            if (-not $sid -or $amt -le 0) { Send-Json $res 400 ([ordered]@{ error = "Student and positive amount required." }); continue }
                            $stu = @($db["students"]) | Where-Object { $_["id"] -eq $sid } | Select-Object -First 1
                            if (-not $stu) { Send-Json $res 404 ([ordered]@{ error = "Student not found." }); continue }
                            $item = [ordered]@{
                                id = New-ShortId "fee"
                                challanNo = "CHL-$([DateTime]::UtcNow.Year)-$(101 + @($db['fee_records']).Count)"
                                studentId = $stu["id"]; studentName = $stu["fullName"]; rollNo = $stu["rollNo"]; grade = $stu["grade"]
                                month = Remove-Html $(if($body["month"]){$body["month"]}else{[DateTime]::UtcNow.ToString("MMMM yyyy")}) 40
                                tuitionFee = $amt; discount = 0; arrears = 0; netPayable = $amt
                                dueDate = [DateTime]::UtcNow.ToString("yyyy-MM-dd"); paidDate = [DateTime]::UtcNow.ToString("yyyy-MM-dd")
                                status = "paid"; paymentMethod = Remove-Html $(if($body["paymentMethod"]){$body["paymentMethod"]}else{"Cash (School Counter)"}) 80
                                receiptNo = "REC-$([DateTime]::UtcNow.Year)-$(Get-Random -Minimum 1000 -Maximum 9999)"
                            }
                            $stu["feeStatus"] = "paid"
                            $db["fee_records"] = @($item) + @($db["fee_records"])
                            Write-JsonStore $script:DbPath $db
                            Add-AuditLog $ctx.user["name"] "FEE_CREATED" "Recorded payment for $($stu['fullName'])." $ip
                            Send-Json $res 201 ([ordered]@{ success = $true; item = $item }); continue
                        }
                        $v = Validate-Entity $col $body
                        if ($v.error) { Send-Json $res 400 ([ordered]@{ error = $v.error }); continue }
                        $item = [ordered]@{ id = New-ShortId ($col.Substring(0, 3)) }
                        foreach ($k in $v.data.Keys) { $item[$k] = $v.data[$k] }
                        if ($col -eq "students" -and -not $item["rollNo"]) {
                            $item["rollNo"] = "AOK-$([DateTime]::UtcNow.Year)-$('{0:D3}' -f (@($db['students']).Count + 1))"
                        }
                        $db[$col] = @($item) + @($db[$col])
                        Write-JsonStore $script:DbPath $db
                        Add-AuditLog $ctx.user["name"] "$($col.ToUpper())_CREATED" "Created $col item $($item['id'])." $ip
                        Send-Json $res 201 ([ordered]@{ success = $true; item = $item }); continue
                    }

                    if (($method -eq "PUT" -or $method -eq "PATCH") -and $id) {
                        $existing = @($db[$col]) | Where-Object { $_["id"] -eq $id } | Select-Object -First 1
                        if (-not $existing) { Send-Json $res 404 ([ordered]@{ error = "Item not found." }); continue }
                        $body = Read-JsonBody $req 131072
                        $merged = [ordered]@{}
                        foreach ($k in $existing.Keys) { $merged[$k] = $existing[$k] }
                        foreach ($k in $body.Keys) { $merged[$k] = $body[$k] }
                        $v = Validate-Entity $col $merged
                        if ($v.error) { Send-Json $res 400 ([ordered]@{ error = $v.error }); continue }
                        foreach ($k in $v.data.Keys) { $existing[$k] = $v.data[$k] }
                        $existing["id"] = $id
                        Write-JsonStore $script:DbPath $db
                        Add-AuditLog $ctx.user["name"] "$($col.ToUpper())_UPDATED" "Updated $col item $id." $ip
                        Send-Json $res 200 ([ordered]@{ success = $true; item = $existing }); continue
                    }

                    if ($method -eq "DELETE" -and $id) {
                        $before = @($db[$col]).Count
                        $db[$col] = @(@($db[$col]) | Where-Object { $_["id"] -ne $id })
                        if (@($db[$col]).Count -eq $before) { Send-Json $res 404 ([ordered]@{ error = "Item not found." }); continue }
                        Write-JsonStore $script:DbPath $db
                        Add-AuditLog $ctx.user["name"] "$($col.ToUpper())_DELETED" "Deleted $col item $id." $ip
                        Send-Json $res 200 ([ordered]@{ success = $true }); continue
                    }
                }

                Send-Json $res 404 ([ordered]@{ error = "Admin API endpoint not found." }); continue
            }

            if ($pathname.StartsWith("/api/")) {
                Send-Json $res 404 ([ordered]@{ error = "API endpoint not found." }); continue
            }

            # ------------------ PROTECTED ADMIN HTML / ASSETS ------------------
            if ($pathname -eq "/admin/login" -or $pathname -eq "/admin/login.html") {
                if (Get-AuthSession $req) { Send-Redirect $res "/admin"; continue }
                Send-File $res (Join-Path $script:RootDir "admin\login.html") "text/html; charset=utf-8"; continue
            }

            if ($pathname -eq "/admin/css/admin.css" -or $pathname -eq "/admin/js/auth.js" -or $pathname -eq "/admin/js/login.js") {
                $ap = Join-Path $script:RootDir ($pathname.TrimStart("/").Replace("/", "\"))
                if (Test-Path $ap) { Send-File $res $ap; continue }
            }

            if ($pathname.StartsWith("/admin/assets/")) {
                if (-not (Get-AuthSession $req)) { Send-Json $res 401 ([ordered]@{ error = "Authentication required." }); continue }
                $fn = [System.IO.Path]::GetFileName($pathname)
                if ($fn -notmatch '^[a-zA-Z0-9._-]+\.(js|css)$') { Send-Json $res 404 ([ordered]@{ error = "Not found." }); continue }
                $fp = Join-Path $script:RootDir "private\admin\$fn"
                if (Test-Path $fp) { Send-File $res $fp } else { Send-Json $res 404 ([ordered]@{ error = "Not found." }) }
                continue
            }

            if ($pathname -eq "/admin" -or $pathname -eq "/admin/" -or $pathname -eq "/admin/index.html") {
                if (-not (Get-AuthSession $req)) { Send-Redirect $res "/admin/login"; continue }
                $adm = Join-Path $script:RootDir "private\admin\index.html"
                if (Test-Path $adm) { Send-File $res $adm "text/html; charset=utf-8" } else { Send-Json $res 500 ([ordered]@{ error = "Admin template missing." }) }
                continue
            }

            if ($pathname.StartsWith("/admin/")) {
                if (-not (Get-AuthSession $req)) { Send-Redirect $res "/admin/login"; continue }
                Send-Json $res 404 ([ordered]@{ error = "Not found." }); continue
            }

            # ------------------ UPLOADED IMAGES ------------------
            if ($pathname.StartsWith("/uploads/")) {
                $fn = [System.IO.Path]::GetFileName($pathname)
                if ($fn -notmatch '^img_[a-f0-9]{24}\.(jpg|png|gif|webp)$') { Send-Json $res 404 ([ordered]@{ error = "Not found." }); continue }
                $fp = Join-Path $script:UploadDir $fn
                if (-not (Test-Path $fp)) { Send-Json $res 404 ([ordered]@{ error = "Not found." }); continue }
                $res.Headers["Content-Disposition"] = "inline"
                $res.Headers["Cache-Control"] = "public, max-age=86400"
                Send-File $res $fp; continue
            }

            # ------------------ PUBLIC STATIC FILES ------------------
            $rel = if ($pathname -eq "/") { "index.html" } else { $pathname.TrimStart("/").Replace("/", "\") }
            $full = [System.IO.Path]::GetFullPath((Join-Path $script:RootDir $rel))
            $rootFull = [System.IO.Path]::GetFullPath($script:RootDir).TrimEnd("\") + "\"
            if (-not $full.StartsWith($rootFull, [StringComparison]::OrdinalIgnoreCase)) {
                Send-Json $res 403 ([ordered]@{ error = "Forbidden" }); continue
            }
            if ([System.IO.Directory]::Exists($full)) { $full = Join-Path $full "index.html" }
            elseif (-not [System.IO.File]::Exists($full) -and [System.IO.File]::Exists($full + ".html")) { $full = $full + ".html" }

            if ([System.IO.File]::Exists($full)) {
                Send-File $res $full
            } else {
                $res.StatusCode = 404
                $nf = Join-Path $script:RootDir "404.html"
                if (Test-Path $nf) {
                    $b = [System.IO.File]::ReadAllBytes($nf)
                    $res.ContentType = "text/html; charset=utf-8"
                    $res.ContentLength64 = $b.Length
                    $res.OutputStream.Write($b, 0, $b.Length)
                } else {
                    Send-Json $res 404 ([ordered]@{ error = "Not Found" })
                }
            }
        } catch {
            $errMsg = "$_"
            if ($errMsg -eq "PAYLOAD_TOO_LARGE") {
                try { Send-Json $res 413 ([ordered]@{ error = "Payload too large." }) } catch {}
            } else {
                Write-Host "[AOK Server Error] $errMsg" -ForegroundColor Red
                try { Send-Json $res 500 ([ordered]@{ error = "Internal server error." }) } catch {}
            }
        } finally {
            try { $res.OutputStream.Close() } catch {}
        }
    }
} finally {
    $listener.Stop()
}

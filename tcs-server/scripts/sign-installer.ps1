param(
    [Parameter(Mandatory = $true)]
    [string[]]$FilePaths,
    [string]$SubjectMatch = "CN=Tactical Chat System (TCS)"
)

$ErrorActionPreference = "Stop"

$cert = Get-ChildItem -Path "Cert:\CurrentUser\My" -CodeSigningCert |
    Where-Object { $_.Subject -like "*$SubjectMatch*" -and $_.NotAfter -gt (Get-Date) } |
    Sort-Object NotAfter -Descending |
    Select-Object -First 1

if (-not $cert) {
    throw "TCS Code Signing certifikat nije pronađen u Cert:\CurrentUser\My ($SubjectMatch)."
}

foreach ($fp in $FilePaths) {
    if (-not (Test-Path $fp)) {
        Write-Warning "Datoteka nije pronađena za potpisivanje: $fp"
        continue
    }
    $sig = $null
    try {
        # Attempt RFC3161 timestamping if online
        $sig = Set-AuthenticodeSignature -FilePath $fp -Certificate $cert -HashAlgorithm SHA256 -TimestampServer "http://timestamp.digicert.com" -ErrorAction Stop
    } catch {
        # Offline fallback (no external timestamp server required)
        $sig = Set-AuthenticodeSignature -FilePath $fp -Certificate $cert -HashAlgorithm SHA256 -ErrorAction Stop
    }
    if (-not $sig -or $sig.SignerCertificate.Thumbprint -ne $cert.Thumbprint) {
        throw "Potpisivanje nije uspjelo za: $fp (Status: $($sig.Status))"
    }
    Write-Output "SIGNED: $fp (Thumbprint: $($cert.Thumbprint), Status: $($sig.Status))"
}

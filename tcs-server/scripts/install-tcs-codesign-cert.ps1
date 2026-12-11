# Instalacija javnog TCS Code Signing certifikata na Windows radne stanice / poslužitelje
# Pokrenuti kao Administrator (ili distribuirati TCS-CodeSign-Public.cer putem AD GPO -> Trusted Root & Trusted Publishers)

$ErrorActionPreference = "Stop"

$cerPath = Join-Path (Split-Path -Parent $PSScriptRoot) "certs\TCS-CodeSign-Public.cer"
if (-not (Test-Path $cerPath)) {
    throw "Javni certifikat nije pronađen na putanji: $cerPath"
}

Write-Output "Instaliram javni TCS certifikat u LocalMachine\Root i LocalMachine\TrustedPublisher..."
Import-Certificate -FilePath $cerPath -CertStoreLocation "Cert:\LocalMachine\Root" | Out-Null
Import-Certificate -FilePath $cerPath -CertStoreLocation "Cert:\LocalMachine\TrustedPublisher" | Out-Null

Write-Output "GOTOVO! Windows sada prepoznaje TCS instalere kao potpisanog i povjerljivog izdavaca (Tactical Chat System (TCS))."

param(
    [Parameter(Mandatory)][string]$Archive,
    [Parameter(Mandatory)][ValidateSet('Attach','Restore')][string]$Mode,
    [Parameter(Mandatory)][string]$OriginalControl,
    [string]$Bootstrap,
    [string]$Fixture
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open($Archive, [IO.Compression.ZipArchiveMode]::Update)
try {
    $controls = @($zip.Entries | Where-Object { $_.FullName -match '^[^/]+/control\.lua$' })
    if ($controls.Count -ne 1) { throw 'Expected exactly one top-level Factorio control.lua' }
    $entry = $controls[0]
    $name = $entry.FullName
    $prefix = $name.Substring(0, $name.LastIndexOf('/') + 1)
    $bootstrapName = $prefix + 'rail_start_bootstrap.lua'
    $fixtureName = $prefix + 'rail_start_fixture.lua'
    if ($Mode -eq 'Attach') {
        if ($zip.GetEntry($bootstrapName) -or $zip.GetEntry($fixtureName)) {
            throw 'Factorio save has already been prepared'
        }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $OriginalControl, $true)
        $control = [IO.File]::ReadAllText($OriginalControl)
        $entry.Delete()
        $replacement = $zip.CreateEntry($name)
        $writer = [IO.StreamWriter]::new($replacement.Open(), [Text.UTF8Encoding]::new($false))
        try { $writer.Write($control + "`nrequire('rail_start_bootstrap')`n") }
        finally { $writer.Dispose() }
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $Bootstrap, $bootstrapName) | Out-Null
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $Fixture, $fixtureName) | Out-Null
    } else {
        $entry.Delete()
        foreach ($extra in @($bootstrapName, $fixtureName)) {
            $existing = $zip.GetEntry($extra)
            if ($existing) { $existing.Delete() }
        }
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $OriginalControl, $name) | Out-Null
    }
} finally {
    $zip.Dispose()
}

# Sauvegarde quotidienne de la vidéothèque (base Neon) vers le NAS. Mode d'emploi : docs/sauvegarde.md
#   -Installer : prépare tout (compte Neon en lecture seule, première sauvegarde, tâche planifiée).
#   sans option : fait une sauvegarde. C'est ce que lance la tâche planifiée.
# Compatible Windows PowerShell 5.1, sans rien installer. Aucun secret dans ce fichier.
param(
  [switch]$Installer,
  [string]$Destination = 'Z:\_sauvegarde-videotheque'
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression

$dossier = Join-Path $env:LOCALAPPDATA 'Videotheque'     # réglages, journal et copie locale
$copies = Join-Path $dossier 'sauvegardes'
$fichierAdresse = Join-Path $dossier 'adresse.txt'       # chiffrée par Windows, lisible par ce compte seulement
$fichierDestinations = Join-Path $dossier 'destinations.txt'
$journal = Join-Path $dossier 'journal.txt'
$role = 'sauvegarde_lecture'
$tache = 'Sauvegarde videotheque'
$utf8 = New-Object System.Text.UTF8Encoding($false)

# Première requête : lit la structure de la base et fabrique la seconde, qui exporte tout en une seule fois.
$requeteStructure = @'
with t as (
  select c.oid, 'public.' || quote_ident(c.relname) q, c.relname::text nom
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
), col as (
  select t.oid, string_agg(quote_ident(a.attname), ', ' order by a.attnum) filter (where a.attgenerated = '') noms,
    string_agg(quote_ident(a.attname) || ' ' || format_type(a.atttypid, a.atttypmod)
      || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') || case when a.attnotnull then ' not null' else '' end,
      E',\n  ' order by a.attnum) def
  from t join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum group by t.oid
), contr as (
  select string_agg('alter table ' || t.q || ' add constraint ' || quote_ident(o.conname) || ' ' || pg_get_constraintdef(o.oid) || ';',
    E'\n' order by o.contype = 'f', t.nom, o.conname) s
  from t join pg_constraint o on o.conrelid = t.oid where o.contype in ('p', 'u', 'c', 'f', 'x')
), ind as (
  select string_agg(pg_get_indexdef(i.indexrelid) || ';', E'\n' order by i.indexrelid::regclass::text) s
  from t join pg_index i on i.indrelid = t.oid where not exists (select 1 from pg_constraint o where o.conindid = i.indexrelid and o.contype in ('p', 'u', 'x'))
), hors as (
  select concat_ws(', ',
    (select 'vues ou séquences : ' || string_agg(relname, ' ') from pg_class where relnamespace = 'public'::regnamespace and relkind in ('v', 'm', 'S', 'f')),
    (select 'fonctions : ' || string_agg(proname, ' ') from pg_proc where pronamespace = 'public'::regnamespace),
    (select 'types : ' || string_agg(typname, ' ') from pg_type where typnamespace = 'public'::regnamespace and typtype in ('e', 'd', 'r')),
    (select 'colonnes calculées : ' || string_agg(t.nom || '.' || a.attname, ' ') from t join pg_attribute a on a.attrelid = t.oid where a.attnum > 0 and not a.attisdropped and (a.attgenerated <> '' or a.attidentity <> '')),
    (select 'déclencheurs : ' || string_agg(tgname, ' ') from pg_trigger g join t on t.oid = g.tgrelid where not g.tgisinternal)) s
)
select translate(encode(convert_to(
  'select translate(encode(convert_to(concat_ws(E''\n'', '
  || quote_literal(E'-- Sauvegarde de la vidéothèque (Neon). À exécuter dans une base VIDE : le script échoue si les tables existent déjà.')
  || $$, '-- Faite le ' || now(), $$
  || quote_literal('-- Non sauvegardé : ' || coalesce(nullif((select s from hors), ''), 'rien'))
  || $$, 'begin;', $$
  || (select string_agg(quote_literal('create table ' || t.q || E' (\n  ' || col.def || E'\n);'), ', ' order by t.nom) from t join col using (oid)) || ', '
  || (select string_agg(format($$(select 'insert into %1$s (%2$s) select %2$s from json_populate_recordset(null::%1$s, ' || quote_literal(json_agg(x)::text) || ');' from %3$s x)$$,
        replace(t.q, '''', ''''''), replace(col.noms, '''', ''''''), t.q), ', ' order by t.nom) from t join col using (oid)) || ', '
  || quote_literal(coalesce((select s from contr), '')) || ', ' || quote_literal(coalesce((select s from ind), ''))
  || $$, 'commit;', '-- FIN DE LA SAUVEGARDE : ' || concat_ws(', ', $$
  || (select string_agg(quote_literal(t.nom || ' = ') || ' || (select count(*) from ' || t.q || ')', ', ' order by t.nom) from t)
  || $$)), 'UTF8'), 'base64'), E'\n', '') as b$$
, 'UTF8'), 'base64'), E'\n', '') as b
'@

function Noter($texte) {
  $ligne = '{0:yyyy-MM-dd HH:mm}  {1}' -f (Get-Date), $texte
  [IO.File]::AppendAllText($journal, $ligne + "`r`n", $utf8)
  Write-Host $ligne
}

# Requêtes SQL par HTTPS, comme dans scaleway/handler.js. Les erreurs ne montrent jamais l'adresse.
function Neon($adresse, $requetes) {
  $serveur = ([Uri]$adresse).Host -replace '^[^.]+\.', 'api.'
  if ($requetes -is [string]) { $corps = @{ query = $requetes; params = @() } }
  else { $corps = @{ queries = @($requetes | ForEach-Object { @{ query = $_; params = @() } }) } }
  $octets = $utf8.GetBytes((ConvertTo-Json $corps -Depth 5 -Compress))
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "https://$serveur/sql" -Body $octets -ContentType 'application/json' -TimeoutSec 120 `
      -Headers @{ 'Neon-Connection-String' = $adresse; 'Neon-Raw-Text-Output' = 'true' }
  } catch {
    $code = $null
    if ($_.Exception.PSObject.Properties['Response'] -and $_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
    $detail = [regex]::Match([string]$_.ErrorDetails, '"message"\s*:\s*"((?:[^"\\]|\\.)*)"').Groups[1].Value
    if ($code) { throw "Neon refuse la demande (code $code) $detail".Trim() }
    throw 'Neon ne répond pas (connexion Internet ?)'
  }
  return $r.Content
}

# Le texte voyage en base64 : les accents ne dépendent pas de la version de PowerShell.
function TexteNeon($adresse, $requete) {
  $m = [regex]::Match((Neon $adresse $requete), '"b"\s*:\s*"([A-Za-z0-9+/=]+)"')
  if (-not $m.Success) { throw 'Réponse de Neon inattendue' }
  return $utf8.GetString([Convert]::FromBase64String($m.Groups[1].Value))
}

function LireZip($chemin) {
  $flux = [IO.File]::OpenRead($chemin)
  try {
    $zip = New-Object IO.Compression.ZipArchive($flux, [IO.Compression.ZipArchiveMode]::Read)
    $lecteur = New-Object IO.StreamReader($zip.Entries[0].Open(), $utf8)
    try { return $lecteur.ReadToEnd() } finally { $lecteur.Dispose() }
  } finally { $flux.Dispose() }
}

# Garde tout pendant 60 jours, puis la première sauvegarde de chaque mois.
function Menage($ou) {
  $limite = (Get-Date).AddDays(-60).ToString('yyyy-MM-dd')
  Get-ChildItem -LiteralPath $ou -Filter 'videotheque-*.zip' | Where-Object { $_.Name -match '^videotheque-\d{4}-\d\d-\d\d_\d{6}\.zip$' } |
    Sort-Object Name | Group-Object { $_.Name.Substring(12, 7) } | ForEach-Object {
      $_.Group | Select-Object -Skip 1 | Where-Object { $_.Name.Substring(12, 10) -lt $limite } | Remove-Item
    }
}

function Sauvegarder {
  $secret = ConvertTo-SecureString ([IO.File]::ReadAllText($fichierAdresse).Trim())
  $adresse = (New-Object Management.Automation.PSCredential('x', $secret)).GetNetworkCredential().Password
  $sql = TexteNeon $adresse (TexteNeon $adresse $requeteStructure)
  $fin = [regex]::Match($sql, '-- FIN DE LA SAUVEGARDE : (.+)$')
  $films = [regex]::Match($fin.Value, '\bFILMS = (\d+)')
  if (-not $films.Success -or [int]$films.Groups[1].Value -eq 0) { throw 'Sauvegarde incomplète ou sans aucun film : rien n''a été gardé' }

  $nom = 'videotheque-{0:yyyy-MM-dd_HHmmss}' -f (Get-Date)
  $local = Join-Path $copies "$nom.zip"
  $flux = [IO.File]::Create("$local.tmp")
  try {
    $zip = New-Object IO.Compression.ZipArchive($flux, [IO.Compression.ZipArchiveMode]::Create)
    $e = $zip.CreateEntry("$nom.sql").Open()
    $octets = $utf8.GetBytes($sql); $e.Write($octets, 0, $octets.Length); $e.Dispose(); $zip.Dispose()
  } finally { $flux.Dispose() }
  if ((LireZip "$local.tmp") -cne $sql) { throw 'Le fichier écrit sur le PC est illisible' }
  Move-Item -LiteralPath "$local.tmp" -Destination $local
  Noter "Copie sur le PC : $nom.zip ($($fin.Groups[1].Value))"
  $hors = [regex]::Match($sql, '-- Non sauvegardé : (.+)').Groups[1].Value.Trim()
  if ($hors -ne 'rien') { Noter "ATTENTION, non sauvegardé : $hors" }

  # Vers le NAS : aussi les copies des jours où il était éteint.
  $nas = [IO.File]::ReadAllLines($fichierDestinations) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
  if (-not $nas) { throw 'NAS inaccessible : la copie est restée sur le PC, elle partira la prochaine fois' }
  $limite = (Get-Date).AddDays(-60).ToString('yyyy-MM-dd')
  foreach ($f in Get-ChildItem -LiteralPath $copies -Filter 'videotheque-*.zip') {
    $cible = Join-Path $nas $f.Name
    if ((Test-Path -LiteralPath $cible) -or $f.Name.Substring(12, 10) -lt $limite) { continue }
    Copy-Item -LiteralPath $f.FullName -Destination "$cible.tmp" -Force
    if ((Get-FileHash -LiteralPath "$cible.tmp").Hash -ne (Get-FileHash -LiteralPath $f.FullName).Hash) { throw "Copie abîmée sur le NAS : $($f.Name)" }
    Move-Item -LiteralPath "$cible.tmp" -Destination $cible
    Noter "Copie sur le NAS : $cible"
  }
  [IO.File]::WriteAllText((Join-Path $dossier 'derniere-reussite.txt'), (Get-Date).ToString('yyyy-MM-dd'))
  Menage $nas
  Menage $copies
}

function Installer {
  [void][IO.Directory]::CreateDirectory($copies)
  [void][IO.Directory]::CreateDirectory($Destination)

  Write-Host "`nDans Neon : ouvre le projet, clique sur Connect, puis sur le bouton de copie de l'adresse."
  Write-Host "Ne la colle nulle part : reviens ici et appuie simplement sur Entrée."
  while ($true) {
    [void](Read-Host)
    $m = [regex]::Match([string](Get-Clipboard -Raw), 'postgres(ql)?://[^\s''"]+')
    if ($m.Success -and $m.Value -notmatch '\*{3}') { $u = [Uri]$m.Value; if ($u.Host -like '*.neon.tech') { break } }
    Write-Host "Je ne trouve pas d'adresse Neon complète dans le presse-papiers. Recopie-la dans Neon, puis appuie sur Entrée."
  }
  $proprietaire = $m.Value
  Set-Clipboard -Value ' '

  # Compte à part, qui ne peut que lire. Son mot de passe est tiré au hasard ici et ne quitte pas ce PC, sauf vers Neon.
  $alea = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($alea); $rng.Dispose()
  $mdp = 'Aa1' + ([BitConverter]::ToString($alea) -replace '-', '').ToLower()
  $verbe = if ((Neon $proprietaire "select 'present' as r from pg_roles where rolname = '$role'") -match '"present"') { 'alter' } else { 'create' }
  [void](Neon $proprietaire @(
    "$verbe role $role login password '$mdp'",
    "grant usage on schema public to $role",
    "grant select on all tables in schema public to $role",
    "alter default privileges in schema public grant select on tables to $role"
  ))
  $adresse = 'postgresql://{0}:{1}@{2}{3}?sslmode=require' -f $role, $mdp, $u.Host, $u.AbsolutePath
  $chiffree = ConvertFrom-SecureString (ConvertTo-SecureString $adresse -AsPlainText -Force)
  [IO.File]::WriteAllText($fichierAdresse, $chiffree)

  # Le chemin réseau complet marche même quand la lettre Z: n'est pas encore reconnectée.
  $destinations = @($Destination)
  $lecteur = Get-PSDrive -Name $Destination.Substring(0, 1) -ErrorAction SilentlyContinue
  if ($lecteur -and "$($lecteur.DisplayRoot)" -like '\\*') { $destinations = @($lecteur.DisplayRoot.TrimEnd('\') + $Destination.Substring(2)) + $destinations }
  [IO.File]::WriteAllLines($fichierDestinations, [string[]]$destinations)

  $script = Join-Path $dossier 'sauvegarde.ps1'
  if ($PSCommandPath -ne $script) { Copy-Item -LiteralPath $PSCommandPath -Destination $script -Force }

  Write-Host "`nPremière sauvegarde..."
  Sauvegarder

  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
  $quand = New-ScheduledTaskTrigger -Daily -At '13:00'
  $reglages = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 90)
  [void](Register-ScheduledTask -TaskName $tache -Action $action -Trigger $quand -Settings $reglages -Force)
  Write-Host "`nC'est prêt : une sauvegarde chaque jour à 13 h, ou dès que le PC est rallumé."
}

if ($Installer) { Installer; exit 0 }
try { Sauvegarder } catch {
  Noter "ÉCHEC : $($_.Exception.Message)"
  # Une alerte à l'écran seulement si rien n'a réussi depuis 3 jours.
  $f = Join-Path $dossier 'derniere-reussite.txt'
  $derniere = if (Test-Path -LiteralPath $f) { [IO.File]::ReadAllText($f).Trim() } else { 'jamais' }
  if ($derniere -eq 'jamais' -or $derniere -lt (Get-Date).AddDays(-3).ToString('yyyy-MM-dd')) {
    [void](New-Object -ComObject WScript.Shell).Popup("La vidéothèque n'est plus sauvegardée (dernière réussite : $derniere).`n$($_.Exception.Message)`nDétails : $journal", 3600, 'Sauvegarde vidéothèque', 48)
  }
  exit 1
}

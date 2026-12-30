"""
Kopia zapasowa bazy i plików strony do folderu kopie/. Uruchamiana przez kopia.bat.

    python tools/kopia.py szybka   -> dane ligi (to, co strona pokazuje każdemu) i pliki; bez hasła
    python tools/kopia.py pelna    -> to samo oraz konta, rangi, zgłoszenia, głosy i telemetria; hasło do bazy i Docker

Baza jest tu tylko czytana. Hasło nie jest nigdzie zapisywane. Folder kopie/ nie trafia do repozytorium
ani na serwer (.gitignore, .vercelignore), a podgląd lokalny go nie udostępnia (tools/serve.py).
"""
import getpass
import http.client
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from preprod import PORT, ROOT, ensure_docker, fail, say

COPIES = ROOT / 'kopie'
FILES = COPIES / 'pliki'  # wspólne dla wszystkich kopii: nazwa pliku na stronie nigdy nie dostaje nowej treści
# kolejność wgrywania: najpierw tabele, do których odwołują się następne
ORDER = ['tracks', 'seasons', 'drivers', 'teams', 'entries', 'roster_changes', 'races', 'results', 'penalties',
         'endurance_cars', 'endurance_events', 'endurance_crews', 'lobbies', 'posts']
PAGE = 1000  # tyle wierszy Supabase oddaje najwyżej w jednym zapytaniu
IMAGE = 'public.ecr.aws/supabase/postgres'  # obraz lokalnej bazy z preprod.bat; jest w nim pg_dump

SQL_HEADER = """\
-- Dane ligi Sim Sport Polska, kopia z {when}.
-- Przywracanie: Supabase → SQL Editor → wklej całość → Run.
-- Dodaje tylko brakujące wiersze. Niczego nie usuwa i nie zmienia wierszy, które są w bazie.
-- Uwaga: wraca też to, co po tej dacie usunięto celowo.
--
-- Nowy, pusty projekt: najpierw supabase/schema.sql, potem poniższe polecenie (schemat dodaje własną listę torów,
-- a tu są te z kopii) i dopiero ten plik:
--   delete from public.tracks where not exists (select 1 from public.seasons);
"""
NETWORK_ERRORS = (OSError, http.client.HTTPException)


# ---------- dane ligi (publiczny odczyt, jak przeglądarka gościa) ----------

def production():
    text = (ROOT / 'js' / 'config.js').read_text(encoding='utf-8')
    found = [re.search(rf"^const {name} = '([^']+)'", text, re.M) for name in ('PROD_URL', 'PROD_KEY')]
    if not all(found):
        fail('Nie udało się odczytać adresu bazy z js/config.js.')
    return [m[1] for m in found]


def public_tables():
    """Lista tabel z publicznym odczytem według schema.sql, więc nowa tabela sama wejdzie do kopii (na końcu)."""
    schema = (ROOT / 'supabase' / 'schema.sql').read_text(encoding='utf-8')
    block = re.search(r'foreach t in array array\[([^\]]+)\] loop(?:(?!end loop).)*"public read"', schema, re.S)
    if not block:
        fail('Nie znaleziono listy publicznych tabel w supabase/schema.sql.')
    tables = re.findall(r"'(\w+)'", block[1]) + re.findall(r'create policy "public read" on public\.(\w+) ', schema)
    return sorted(tables, key=lambda t: ORDER.index(t) if t in ORDER else len(ORDER))


def get(url, **headers):
    return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60)


def read_table(url, key, table):
    rows = []
    while True:
        with get(f'{url}/rest/v1/{table}?select=*&order=id&limit={PAGE}&offset={len(rows)}', apikey=key, Prefer='count=exact') as r:
            page = json.load(r)
            total = int(r.headers['Content-Range'].rsplit('/', 1)[1])
        rows += page
        if not page or len(rows) >= total:
            break
    if len(rows) != total or len({r['id'] for r in rows}) != total:
        fail(f'Tabela {table} zmieniła się w trakcie odczytu. Uruchom kopię jeszcze raz.')
    return rows


def read_league(url, key):
    data = {}
    for table in public_tables():
        try:
            data[table] = read_table(url, key, table)
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            say(f'  {table}: tej tabeli nie ma jeszcze w bazie (brak aktualizacji SQL)')
    return data


def to_json(data):
    """Zwykły JSON, ale z jednym wierszem tabeli w linii — da się go czytać i porównywać."""
    tables = (f'{json.dumps(t)}: [' + ','.join(f'\n{json.dumps(r, ensure_ascii=False)}' for r in rows) + ']' for t, rows in data.items())
    return '{' + ',\n'.join(tables) + '}\n'


def to_sql(data, when):
    parts = [SQL_HEADER.format(when=when), 'begin;\n']
    for table, rows in data.items():
        if not rows:
            continue
        # kolumny wprost: jeśli tabela dostanie później nowe, przywrócone wiersze będą w nich miały wartość domyślną
        columns = ', '.join(f'"{c}"' for c in rows[0])
        body = ',\n'.join(json.dumps({k: v for k, v in r.items() if v is not None}, ensure_ascii=False) for r in rows).replace("'", "''")
        parts.append(f'insert into public."{table}" ({columns})\nselect {columns}\n'
                     f"from json_populate_recordset(null::public.\"{table}\", '[\n{body}\n]')\non conflict do nothing;\n")
    return '\n'.join([*parts, 'commit;\n'])


# ---------- pliki (zdjęcia, mapy torów, powtórki) ----------

def save(path, body):
    """Zapis przez plik tymczasowy — przerwany nie zostawia urwanego pliku pod właściwą nazwą."""
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + '.part')
    part.write_bytes(body)
    part.replace(path)


def download_files(url, data):
    base = f'{url}/storage/v1/object/public/'
    names = {m.split('?')[0] for m in re.findall(re.escape(base) + r'([^"\\\s<>)]+)', json.dumps(data, ensure_ascii=False))}
    names |= {f"powtorki/{r['replay_path']}" for r in data.get('races', []) if r.get('replay_path')}
    new, failed = 0, []
    for name in sorted(names):
        path = (FILES / urllib.parse.unquote(name)).resolve()
        if path.is_relative_to(FILES) and path.exists():
            continue
        try:
            if not path.is_relative_to(FILES):
                raise ValueError('nieprawidłowa nazwa')
            with get(base + name) as r:
                save(path, r.read())
            new += 1
        except (*NETWORK_ERRORS, ValueError) as e:  # brak jednego pliku nie przerywa kopii
            failed.append(f'{name} ({e})')
    say(f'Pliki: {len(names) - len(failed)} z {len(names)}, w tym nowe: {new}')
    for line in failed:
        say(f'  [UWAGA] nie pobrano: {line}')


# ---------- pełna kopia (hasło do bazy) ----------

def ask_connection(url):
    ref = re.search(r'//([^.]+)\.', url)[1]
    say('\nPełna kopia wymaga adresu bazy i hasła do niej (to nie jest hasło do strony ani do Supabase):\n'
        '  1. Supabase → projekt ligi → „Connect” u góry → „Session pooler” → skopiuj adres postgresql://…\n'
        '  2. Hasła nie pamiętasz? W tym samym oknie jest „Reset database password”. Strona z niego nie korzysta.')
    address = input('Adres: ').strip()
    m = re.search(r'postgres(?:ql)?://([^:/\s]+):.*@([\w.-]+):(\d+)/(\w+)', address)
    if not m or 'pooler' not in m[2] or m[3] != '5432':
        fail('To nie jest adres „Session pooler”. Powinien wyglądać tak: postgresql://postgres.…@….pooler.supabase.com:5432/postgres')
    if m[1] != f'postgres.{ref}':
        fail('Ten adres prowadzi do innego projektu Supabase niż baza strony (js/config.js).')
    password = getpass.getpass('Hasło do bazy (nie widać go podczas wpisywania): ').strip()
    return [*m.groups(), password]


def check_preview():
    """Podgląd uruchomiony przed dodaniem blokady w serve.py pokazywałby folder kopie/ w sieci domowej."""
    try:
        with get(f'http://127.0.0.1:{PORT}/kopie/'):
            pass
    except OSError:
        return  # podgląd nie działa albo folderu nie udostępnia
    fail('Działający podgląd strony udostępnia folder kopie/. Zamknij okno preprod.bat, uruchom go ponownie i dopiero wtedy zrób pełną kopię.')


def dump_everything(connection, path):
    user, host, port, name, password = connection
    images = subprocess.run(['docker', 'images', '--format', '{{.Repository}}:{{.Tag}}', IMAGE], capture_output=True, text=True).stdout.split()
    if not images:
        fail('Brak obrazu bazy na tym komputerze. Uruchom raz preprod.bat (Start) i spróbuj ponownie.')
    # hasło idzie przez zmienną środowiskową, więc nie ma go w poleceniu ani w pliku
    env = {'PGSSLMODE': 'require', **os.environ, 'PGPASSWORD': password}
    part = path.with_name(path.name + '.part')
    with open(part, 'wb') as out:
        r = subprocess.run(['docker', 'run', '--rm', '-e', 'PGPASSWORD', '-e', 'PGSSLMODE', '--entrypoint', 'pg_dump', images[0],
                            '-h', host, '-p', port, '-U', user, '-d', name, '--no-password',
                            '--data-only', '--column-inserts', '--on-conflict-do-nothing', '--no-owner', '--no-privileges',
                            '-t', 'public.*', '-t', 'auth.users', '-t', 'auth.identities'],
                           stdout=out, stderr=subprocess.PIPE, env=env)
    if r.returncode:
        part.unlink()
        error = r.stderr.decode('utf-8', 'replace').strip()
        hint = '\nNajpewniej hasło do bazy jest inne. Nowe ustawisz w Supabase: „Connect” → „Reset database password”.' if 'password authentication' in error else ''
        fail(f'Pełna kopia się nie udała (dane ligi są zapisane). Komunikat bazy:\n{error}{hint}')
    part.replace(path)


def main(full):
    url, key = production()
    if full:
        ensure_docker()
        COPIES.mkdir(exist_ok=True)
        check_preview()
        connection = ask_connection(url)
    say('Czytam dane ligi…')
    try:
        data = read_league(url, key)
    except NETWORK_ERRORS as e:
        fail(f'Baza nie odpowiada ({e}). Nic nie zostało zapisane — sprawdź internet i spróbuj ponownie.')
    target = COPIES / time.strftime('%Y-%m-%d_%H-%M-%S')
    save(target / 'dane.json', to_json(data).encode('utf-8'))
    save(target / 'dane.sql', to_sql(data, time.strftime('%Y-%m-%d %H:%M')).encode('utf-8'))
    say('  ' + ', '.join(f'{t} {len(rows)}' for t, rows in data.items()))
    download_files(url, data)
    if full:
        say('Zapisuję całą bazę…')
        dump_everything(connection, target / 'pelna.sql')
    say(f'\nGotowe: {target}')
    if full:
        say('W pelna.sql są e-maile i konta użytkowników — nie wysyłaj tego pliku nikomu.')
    else:
        say('Bez kont, rang, zgłoszeń, głosów i telemetrii — te zapisuje tylko pełna kopia.')


if __name__ == '__main__':
    mode = sys.argv[1] if len(sys.argv) > 1 else 'szybka'
    if mode not in ('szybka', 'pelna'):
        fail(f'Nieznane polecenie: {mode}')
    main(mode == 'pelna')

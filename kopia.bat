@echo off
rem Kopia zapasowa bazy i plikow strony do folderu kopie\ (baza jest tylko czytana).
rem Uzycie: kopia.bat [szybka | pelna]  (bez parametru - menu)
chcp 65001 >nul
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo [BLAD] Nie znaleziono Pythona. Zainstaluj go z https://www.python.org/downloads/ ^(zaznacz "Add python.exe to PATH"^).
  pause
  exit /b 1
)

if not "%~1"=="" (
  python tools\kopia.py %*
  goto :end
)

echo.
echo  Sim Sport Polska - kopia zapasowa
echo  ---------------------------------
echo   1. Szybka - dane ligi i pliki strony, bez hasla
echo   2. Pelna  - takze konta, rangi, zgloszenia, glosy i telemetria (haslo do bazy, Docker)
echo.
choice /c 12 /n /m "Wybierz [1-2]: "
if errorlevel 2 python tools\kopia.py pelna & goto :end
python tools\kopia.py szybka

:end
pause

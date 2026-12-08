@echo off
title VibeCodingNFS - Windows Guvenlik Duvari LAN Izni
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Yonetici izni isteniyor...
    powershell -Command "Start-Process '%~f0' -Verb RunAs"
    exit /b
)

echo VibeCodingNFS LAN portu (5173) Windows Guvenlik Duvarinda aciliyor...
netsh advfirewall firewall delete rule name="VibeCodingNFS LAN 5173" >nul 2>&1
netsh advfirewall firewall add rule name="VibeCodingNFS LAN 5173" dir=in action=allow protocol=TCP localport=5173 profile=any

echo.
echo [TAMAM] TCP 5173 portu tum ag profillerinde (Wi-Fi / Hotspot / LAN) acildi!
echo Artik arkadaslarin tek porttan (http://IP_ADRESIN:5173) baglanabilir.
echo.
pause

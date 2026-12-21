@echo off
title SpeedForNeed - LAN Cok Oyunculu Yaris Sunucusu (Yuksek Performans)
set PATH=C:\Program Files\nodejs;%PATH%
echo SpeedForNeed optimize edilmis LAN sunucusu derlenip baslatiliyor...
echo (Vite proxy olmadan tek portta sifir gecikme!)
echo.
call npm.cmd run start:lan
pause

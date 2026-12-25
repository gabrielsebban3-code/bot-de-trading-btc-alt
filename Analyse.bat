@echo off
rem Appli locale "Analyse" : ouvre la page avec le bouton pour lancer l'analyse de marche.
rem Garde cette fenetre ouverte pendant l'analyse. Pour quitter : ferme-la.
chcp 65001 >nul
title Analyse - garde cette fenetre ouverte
cd /d "%~dp0"
set "NODE=%LOCALAPPDATA%\Programs\node-v26.15.1-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" scripts\analyse-app.mjs %*
if errorlevel 1 pause

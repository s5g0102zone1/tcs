!macro customInstall
  SetShellVarContext current
  IfFileExists "$APPDATA\tactical-chat-system-server\data\*.*" 0 doneCleanCheck
    MessageBox MB_YESNO|MB_ICONQUESTION "Pronadeni su stari podaci prethodne instalacije TCS Posluzitelja (stare poruke, kanali, grupe, karta i backupovi).$\r$\n$\r$\nZelite li ih obrisati za potpuno cistu (frisku) instalaciju?" IDNO doneCleanCheck
    nsExec::ExecToLog 'taskkill /F /IM "Tactical Chat System - Server.exe"'
    RMDir /r "$APPDATA\tactical-chat-system-server"
    RMDir /r "$LOCALAPPDATA\tactical-chat-system-server"
    nsExec::ExecToLog 'cmd.exe /C for /D %U in ("C:\Users\*") do (if exist "%U\AppData\Roaming\tactical-chat-system-server" rmdir /S /Q "%U\AppData\Roaming\tactical-chat-system-server" & if exist "%U\AppData\Local\tactical-chat-system-server" rmdir /S /Q "%U\AppData\Local\tactical-chat-system-server")'
  doneCleanCheck:
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'taskkill /F /IM "Tactical Chat System - Server.exe"'
  SetShellVarContext current
  RMDir /r "$APPDATA\tactical-chat-system-server"
  RMDir /r "$LOCALAPPDATA\tactical-chat-system-server"
  RMDir /r "$APPDATA\Tactical Chat System - Server"
  RMDir /r "$LOCALAPPDATA\Tactical Chat System - Server"
  SetShellVarContext all
  RMDir /r "$APPDATA\tactical-chat-system-server"
  RMDir /r "$LOCALAPPDATA\tactical-chat-system-server"
  nsExec::ExecToLog 'cmd.exe /C for /D %U in ("C:\Users\*") do (if exist "%U\AppData\Roaming\tactical-chat-system-server" rmdir /S /Q "%U\AppData\Roaming\tactical-chat-system-server" & if exist "%U\AppData\Local\tactical-chat-system-server" rmdir /S /Q "%U\AppData\Local\tactical-chat-system-server")'
!macroend

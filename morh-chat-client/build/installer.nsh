!macro customInstall
  SetShellVarContext current
  IfFileExists "$APPDATA\tactical-chat-system-client\*.*" 0 doneCleanCheck
    MessageBox MB_YESNO|MB_ICONQUESTION "Pronadeni su stari podaci prethodne instalacije TCS Klijenta (spremljena prijava i postavke).$\r$\n$\r$\nZelite li ih obrisati za potpuno cistu (frisku) instalaciju?" IDNO doneCleanCheck
    nsExec::ExecToLog 'taskkill /F /IM "Tactical Chat System - Klijent.exe"'
    RMDir /r "$APPDATA\tactical-chat-system-client"
    RMDir /r "$LOCALAPPDATA\tactical-chat-system-client"
    nsExec::ExecToLog 'cmd.exe /C for /D %U in ("C:\Users\*") do (if exist "%U\AppData\Roaming\tactical-chat-system-client" rmdir /S /Q "%U\AppData\Roaming\tactical-chat-system-client" & if exist "%U\AppData\Local\tactical-chat-system-client" rmdir /S /Q "%U\AppData\Local\tactical-chat-system-client")'
  doneCleanCheck:
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'taskkill /F /IM "Tactical Chat System - Klijent.exe"'
  SetShellVarContext current
  RMDir /r "$APPDATA\tactical-chat-system-client"
  RMDir /r "$LOCALAPPDATA\tactical-chat-system-client"
  RMDir /r "$APPDATA\Tactical Chat System - Klijent"
  RMDir /r "$LOCALAPPDATA\Tactical Chat System - Klijent"
  SetShellVarContext all
  RMDir /r "$APPDATA\tactical-chat-system-client"
  RMDir /r "$LOCALAPPDATA\tactical-chat-system-client"
  nsExec::ExecToLog 'cmd.exe /C for /D %U in ("C:\Users\*") do (if exist "%U\AppData\Roaming\tactical-chat-system-client" rmdir /S /Q "%U\AppData\Roaming\tactical-chat-system-client" & if exist "%U\AppData\Local\tactical-chat-system-client" rmdir /S /Q "%U\AppData\Local\tactical-chat-system-client")'
!macroend

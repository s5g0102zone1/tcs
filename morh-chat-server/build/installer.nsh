!ifdef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.tcsGuiInit
!else
  !define MUI_CUSTOMFUNCTION_GUIINIT tcsGuiInit
!endif

!macro customWelcomePage
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customHeader
  !ifdef BUILD_UNINSTALLER
    Function un.tcsGuiInit
      StrCmp $LANGUAGE "1033" 0 doneUnSidebarSwap
        SetOverwrite on
        File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${BUILD_RESOURCES_DIR}\installerSidebar-en.bmp"
      doneUnSidebarSwap:
    FunctionEnd
  !else
    Function tcsGuiInit
      StrCmp $LANGUAGE "1033" 0 doneSidebarSwap
        SetOverwrite on
        File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${BUILD_RESOURCES_DIR}\installerSidebar-en.bmp"
      doneSidebarSwap:
    FunctionEnd
  !endif
!macroend

!macro customUnInit
  IfFileExists "$INSTDIR\resources\default-lang.txt" 0 doneUnLangRead
    FileOpen $9 "$INSTDIR\resources\default-lang.txt" r
    FileRead $9 $8
    FileClose $9
    StrCmp $8 "en" 0 doneUnLangRead
      StrCpy $LANGUAGE "1033"
  doneUnLangRead:
!macroend

!macro customInstall
  SetShellVarContext current
  IfFileExists "$APPDATA\tactical-chat-system-server\data\*.*" 0 doneCleanCheck
    StrCmp $LANGUAGE "1033" askEnglish
      MessageBox MB_YESNO|MB_ICONQUESTION "Pronadeni su stari podaci prethodne instalacije TCS Posluzitelja (stare poruke, kanali, grupe, karta i backupovi).$\r$\n$\r$\nZelite li ih obrisati za potpuno cistu (frisku) instalaciju?" IDNO doneCleanCheck
      Goto doWipe
    askEnglish:
      MessageBox MB_YESNO|MB_ICONQUESTION "Previous TCS Server installation data was found (old messages, channels, groups, map, and backups).$\r$\n$\r$\nDo you want to delete it for a completely clean (fresh) installation?" IDNO doneCleanCheck
    doWipe:
    nsExec::ExecToLog 'taskkill /F /IM "Tactical Chat System - Server.exe"'
    RMDir /r "$APPDATA\tactical-chat-system-server"
    RMDir /r "$LOCALAPPDATA\tactical-chat-system-server"
    nsExec::ExecToLog 'cmd.exe /C for /D %U in ("C:\Users\*") do (if exist "%U\AppData\Roaming\tactical-chat-system-server" rmdir /S /Q "%U\AppData\Roaming\tactical-chat-system-server" & if exist "%U\AppData\Local\tactical-chat-system-server" rmdir /S /Q "%U\AppData\Local\tactical-chat-system-server")'
  doneCleanCheck:

  ; Save chosen installer language so first app launch starts in that language
  FileOpen $9 "$INSTDIR\resources\default-lang.txt" w
  StrCmp $LANGUAGE "1033" writeEn
    FileWrite $9 "hr"
    Goto doneLangWrite
  writeEn:
    FileWrite $9 "en"
  doneLangWrite:
  FileClose $9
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

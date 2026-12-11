!define MUI_LANGDLL_WINDOWTITLE "Jezik instalacije / Installer Language"
!define MUI_LANGDLL_INFO "Odaberite jezik instalacije (Select installer language):"

!ifdef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.tcsGuiInit
!else
  !define MUI_CUSTOMFUNCTION_GUIINIT tcsGuiInit
!endif

!macro preInit
  StrCpy $LANGUAGE ${LANG_CROATIAN}
!macroend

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
  IfFileExists "$APPDATA\tactical-chat-system-client\*.*" 0 doneCleanCheck
    StrCmp $LANGUAGE "1033" askEnglish
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Pronadeni su stari podaci prethodne instalacije TCS Klijenta (spremljena prijava i postavke).$\r$\n$\r$\nZelite li ih obrisati za potpuno cistu (frisku) instalaciju?" /SD IDNO IDNO doneCleanCheck
      Goto doWipe
    askEnglish:
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Previous TCS Client installation data was found (saved login and settings).$\r$\n$\r$\nDo you want to delete it for a completely clean (fresh) installation?" /SD IDNO IDNO doneCleanCheck
    doWipe:
    nsExec::ExecToLog 'taskkill /F /IM "Tactical Chat System - Klijent.exe"'
    RMDir /r "$APPDATA\tactical-chat-system-client"
    RMDir /r "$LOCALAPPDATA\tactical-chat-system-client"
    nsExec::ExecToLog 'cmd.exe /C for /D %U in ("C:\Users\*") do (if exist "%U\AppData\Roaming\tactical-chat-system-client" rmdir /S /Q "%U\AppData\Roaming\tactical-chat-system-client" & if exist "%U\AppData\Local\tactical-chat-system-client" rmdir /S /Q "%U\AppData\Local\tactical-chat-system-client")'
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
  nsExec::ExecToLog 'taskkill /F /IM "Tactical Chat System - Klijent.exe"'
  StrCmp $LANGUAGE "1033" askUnEnglish
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Zelite li obrisati i spremljene korisnicke podatke TCS Klijenta (postavke, spremljena prijava i lokalna predmemorija)?$\r$\n$\r$\nOdaberite NE ako samo radite nadogradnju ili zelite zadrzati postavke." /SD IDNO IDNO doneUnWipe
    Goto doUnWipe
  askUnEnglish:
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Do you also want to delete saved TCS Client user data (settings, saved login, and local cache)?$\r$\n$\r$\nChoose NO if you are upgrading or want to keep your settings." /SD IDNO IDNO doneUnWipe
  doUnWipe:
  SetShellVarContext current
  RMDir /r "$APPDATA\tactical-chat-system-client"
  RMDir /r "$LOCALAPPDATA\tactical-chat-system-client"
  RMDir /r "$APPDATA\Tactical Chat System - Klijent"
  RMDir /r "$LOCALAPPDATA\Tactical Chat System - Klijent"
  SetShellVarContext all
  RMDir /r "$APPDATA\tactical-chat-system-client"
  RMDir /r "$LOCALAPPDATA\tactical-chat-system-client"
  nsExec::ExecToLog 'cmd.exe /C for /D %U in ("C:\Users\*") do (if exist "%U\AppData\Roaming\tactical-chat-system-client" rmdir /S /Q "%U\AppData\Roaming\tactical-chat-system-client" & if exist "%U\AppData\Local\tactical-chat-system-client" rmdir /S /Q "%U\AppData\Local\tactical-chat-system-client")'
  doneUnWipe:
!macroend

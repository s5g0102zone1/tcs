!macro customUnInstall
  SetShellVarContext current
  RMDir /r "$APPDATA\tactical-chat-system-client"
  RMDir /r "$LOCALAPPDATA\tactical-chat-system-client"
  RMDir /r "$APPDATA\Tactical Chat System - Klijent"
  RMDir /r "$LOCALAPPDATA\Tactical Chat System - Klijent"
  SetShellVarContext all
  RMDir /r "$APPDATA\tactical-chat-system-client"
  RMDir /r "$LOCALAPPDATA\tactical-chat-system-client"
!macroend

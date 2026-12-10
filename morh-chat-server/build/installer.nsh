!macro customUnInstall
  SetShellVarContext current
  RMDir /r "$APPDATA\tactical-chat-system-server"
  RMDir /r "$LOCALAPPDATA\tactical-chat-system-server"
  RMDir /r "$APPDATA\Tactical Chat System - Server"
  RMDir /r "$LOCALAPPDATA\Tactical Chat System - Server"
  SetShellVarContext all
  RMDir /r "$APPDATA\tactical-chat-system-server"
  RMDir /r "$LOCALAPPDATA\tactical-chat-system-server"
!macroend

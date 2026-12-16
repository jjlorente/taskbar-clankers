; Runs before the app's files are removed. Without this, the AI tools would keep
; calling a program that no longer exists. Updates keep everything connected.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" cleanup'
  ${EndIf}
!macroend

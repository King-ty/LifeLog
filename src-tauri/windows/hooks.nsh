!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\timeflow" "" "URL:LifeLog"
  WriteRegStr HKCU "Software\Classes\timeflow" "URL Protocol" ""
  ; NSIS only expands $" inside double-quoted strings; single quotes would
  ; write the literal characters $" into the registry and break activation.
  WriteRegStr HKCU "Software\Classes\timeflow\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr HKCU "Software\Classes\timeflow\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
!macroend
!macro NSIS_HOOK_PREUNINSTALL
  ReadRegStr $R0 HKCU "Software\Classes\timeflow\shell\open\command" ""
  StrCmp $R0 "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\"" 0 +2
  DeleteRegKey HKCU "Software\Classes\timeflow"
!macroend

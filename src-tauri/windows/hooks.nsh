; Manage the bundled CLI's entry in the per-user Path without putting paths on
; the PowerShell command line (avoids quoting/special-character pitfalls).
; Failures never abort installation/uninstall; upgrades skip removal and the
; new install's POSTINSTALL re-adds idempotently.
!macro LifelogRunCliPath ACTION
  ${If} ${FileExists} "$INSTDIR\cli\cli-path.ps1"
    ClearErrors
    ; Per-user installs run as the user; HKCU Path is always per-user.
    System::Call 'kernel32::SetEnvironmentVariableW(w "LIFELOG_CLI_DIR", w "$INSTDIR\cli")i'
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\cli\cli-path.ps1" -Action ${ACTION}'
    Pop $R1
    System::Call 'kernel32::SetEnvironmentVariableW(w "LIFELOG_CLI_DIR", p 0)i'
    ${If} $R1 <> 0
      DetailPrint "LifeLog CLI Path ${ACTION} returned $R1 (non-fatal; CLI remains in $INSTDIR\cli)"
    ${EndIf}
  ${EndIf}
!macroend
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\timeflow" "" "URL:LifeLog"
  WriteRegStr HKCU "Software\Classes\timeflow" "URL Protocol" ""
  ; NSIS only expands $" inside double-quoted strings; single quotes would
  ; write the literal characters $" into the registry and break activation.
  WriteRegStr HKCU "Software\Classes\timeflow\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr HKCU "Software\Classes\timeflow\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  !insertmacro LifelogRunCliPath add
!macroend
!macro NSIS_HOOK_PREUNINSTALL
  ReadRegStr $R0 HKCU "Software\Classes\timeflow\shell\open\command" ""
  StrCmp $R0 "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\"" 0 +2
  DeleteRegKey HKCU "Software\Classes\timeflow"
  ${If} $UpdateMode <> 1
    !insertmacro LifelogRunCliPath remove
  ${EndIf}
!macroend

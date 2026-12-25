; An update can't replace the server while it runs, and it runs for a few seconds after the app has closed. Setup would
; stop halfway with "Error opening file for writing". So close the app here, wait for the server, and only then go on.
!macro NSIS_HOOK_PREINSTALL
  ${If} ${FileExists} "$INSTDIR\server\fundaos-server.exe"
    !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    Push $R8
    Push $R9
    ${For} $R8 1 40
      ; A program that runs can't be opened for writing.
      ClearErrors
      FileOpen $R9 "$INSTDIR\server\fundaos-server.exe" a
      ${IfNot} ${Errors}
        FileClose $R9
        ${Break}
      ${EndIf}
      Sleep 250
    ${Next}
    ; One that hangs is closed the way the app is.
    !insertmacro CheckIfAppIsRunning "$INSTDIR\server\fundaos-server.exe" "${PRODUCTNAME}"
    ; What the last version had and this one doesn't would stay behind, and the server could load it.
    RMDir /r "$INSTDIR\server\_internal"
    Pop $R9
    Pop $R8
  ${EndIf}
!macroend

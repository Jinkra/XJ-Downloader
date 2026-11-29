; Interactive uninstalls (Windows Settings → Apps) open the 小金下载器 uninstall wizard;
; silent ones (/S, used by the wizard itself and by upgrades) run the stock NSIS steps.
!macro jinkraUninstallWizard
  ${IfNot} ${Silent}
    IfFileExists "$INSTDIR\resources\xj-downloader-uninstall-ui.exe" 0 jinkra_uninstall_native
    IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 jinkra_uninstall_native
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    ClearErrors
    CopyFiles /SILENT "$INSTDIR\resources\xj-downloader-uninstall-ui.exe" "$PLUGINSDIR"
    IfErrors jinkra_uninstall_native
    ExecWait '"$PLUGINSDIR\xj-downloader-uninstall-ui.exe" --uninstall "$INSTDIR"' $R8
    IfErrors jinkra_uninstall_native
    SetErrorLevel $R8
    Quit
  jinkra_uninstall_native:
    SetOutPath "$INSTDIR"
  ${EndIf}
!macroend

!macro customInstall
  ${GetParameters} $R8
  ClearErrors
  ${GetOptions} $R8 "/JINKRA_QUICK_LAUNCH" $R9
  ${IfNot} ${Errors}
    ${IfNot} ${FileExists} "$QUICKLAUNCH\小金下载器.lnk"
      CreateDirectory "$QUICKLAUNCH"
      ClearErrors
      CreateShortCut "$QUICKLAUNCH\小金下载器.lnk" "$appExe" "" "$appExe" 0
      ${IfNot} ${Errors}
        WinShell::SetLnkAUMI "$QUICKLAUNCH\小金下载器.lnk" "${APP_ID}"
        WriteRegStr HKCU "Software\Jinkra\Downloader" "QuickLaunchTarget" "$appExe"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro customUnInstall
  ${IfNot} ${isKeepShortcuts}
    ReadRegStr $R8 HKCU "Software\Jinkra\Downloader" "QuickLaunchTarget"
    ${If} $R8 == "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      WinShell::UninstShortcut "$QUICKLAUNCH\小金下载器.lnk"
      Delete "$QUICKLAUNCH\小金下载器.lnk"
      DeleteRegValue HKCU "Software\Jinkra\Downloader" "QuickLaunchTarget"
    ${EndIf}
    DeleteRegValue HKCU "Software\Jinkra\Downloader" "InstallLocation"
    DeleteRegKey /ifempty HKCU "Software\Jinkra\Downloader"
  ${EndIf}
!macroend

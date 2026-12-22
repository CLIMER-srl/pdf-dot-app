; Offer "Open with" for this user without replacing the default PDF application.
!macro customInstall
  WriteRegStr HKCU "Software\Classes\CLIMER.PDFReader" "" "PDF Reader"
  WriteRegStr HKCU "Software\Classes\CLIMER.PDFReader\DefaultIcon" "" '"$appExe",0'
  WriteRegStr HKCU "Software\Classes\CLIMER.PDFReader\shell\open\command" "" '"$appExe" "%1"'
  WriteRegNone HKCU "Software\Classes\.pdf\OpenWithProgids" "CLIMER.PDFReader"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\Classes\.pdf\OpenWithProgids" "CLIMER.PDFReader"
  DeleteRegKey HKCU "Software\Classes\CLIMER.PDFReader"
!macroend

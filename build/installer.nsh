!macro customHeader
  BrandingText "TENNO RELAY  /  WINDOWS"
  !define /redef MUI_BGCOLOR "171B23"
  !define /redef MUI_TEXTCOLOR "E4E9F1"
  !define MUI_FINISHPAGE_TITLE "Tenno Relay установлен"
  !define MUI_FINISHPAGE_TEXT "Откройте приложение, чтобы перейти к профилю Warframe и событиям мира."
!macroend

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "TENNO RELAY"
  !define MUI_WELCOMEPAGE_TEXT "Компаньон Warframe для Windows.$\r$\n$\r$\nВыберите папку установки. После завершения Tenno Relay появится в меню «Пуск».$\r$\n$\r$\nНажмите «Далее», чтобы продолжить."
  !insertmacro MUI_PAGE_WELCOME
!macroend

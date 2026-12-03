#ifndef SourceRoot
  #define SourceRoot "..\artifacts\CompositionOCR-Windows"
#endif

[Setup]
AppId={{AD5B5887-2B59-4BBB-876D-39D1708B2CF8}
AppName=作文 OCR
AppVersion=1.2.0
DefaultDirName={localappdata}\Programs\CompositionOCR
DefaultGroupName=作文 OCR
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\artifacts
OutputBaseFilename=CompositionOCR-Setup-1.2.0
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\CompositionOCR.exe
CloseApplications=yes

[Languages]
Name: "chinesetraditional"; MessagesFile: "ChineseTraditional.isl"

[Tasks]
Name: "desktopicon"; Description: "建立桌面捷徑"; Flags: unchecked

[Files]
Source: "{#SourceRoot}\*"; DestDir: "{app}"; Excludes: "CompositionOCR-Standard.exe,CompositionOCR-High.exe,__pycache__\*,*.pyc"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\作文 OCR"; Filename: "{app}\CompositionOCR.exe"
Name: "{autodesktop}\作文 OCR"; Filename: "{app}\CompositionOCR.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\CompositionOCR.exe"; Description: "啟動作文 OCR（自動偵測配備）"; Flags: nowait postinstall skipifsilent

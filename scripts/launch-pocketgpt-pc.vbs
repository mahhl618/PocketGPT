Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
bridgePath = fso.BuildPath(scriptDir, "pc-bridge.mjs")
Set WshShell = CreateObject("WScript.Shell")
' Silently ensure localhost:3080 bridge is running (no console window)
WshShell.Run """C:\Program Files\nodejs\node.exe"" """ & bridgePath & """", 0, False
WScript.Sleep 600

' Launch Chrome in pure standalone app window on http://localhost:3080 (zero "Not Secure" banner!)
chrome1 = "C:\Program Files\Google\Chrome\Application\chrome.exe"
chrome2 = "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
chrome3 = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Google\Chrome\Application\chrome.exe"
If fso.FileExists(chrome1) Then
  WshShell.Run """" & chrome1 & """ --app=http://localhost:3080", 1, False
ElseIf fso.FileExists(chrome2) Then
  WshShell.Run """" & chrome2 & """ --app=http://localhost:3080", 1, False
ElseIf fso.FileExists(chrome3) Then
  WshShell.Run """" & chrome3 & """ --app=http://localhost:3080", 1, False
Else
  WshShell.Run "http://localhost:3080", 1, False
End If
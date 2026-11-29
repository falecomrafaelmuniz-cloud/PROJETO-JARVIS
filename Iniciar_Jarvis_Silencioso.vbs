Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
currentDir = fso.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = currentDir

pythonw = currentDir & "\.venv\Scripts\pythonw.exe"
psScript = currentDir & "\start_jarvis.ps1"

If fso.FileExists(pythonw) Then
    cmd = """" & pythonw & """ -c ""import subprocess; subprocess.Popen(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',r'" & psScript & "'], creationflags=0x08000000, close_fds=True)"""
    WshShell.Run cmd, 0, False
Else
    WshShell.Run "conhost.exe --headless powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & psScript & """", 0, False
End If

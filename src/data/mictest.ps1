# Mic test for the voice agent. Speak for 30 seconds after it starts.
Add-Type -AssemblyName System.Speech

Write-Host "Installed speech recognizers:"
[System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() |
  ForEach-Object { Write-Host "  $($_.Culture) - $($_.Description)" }

$rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine
$choices = New-Object System.Speech.Recognition.Choices
$choices.Add([string[]]('open notepad', 'git status', 'open downloads'))
$gb = New-Object System.Speech.Recognition.GrammarBuilder
$gb.Culture = $rec.RecognizerInfo.Culture
$gb.Append('jarvis')
$gb.Append($choices)
$rec.LoadGrammar((New-Object System.Speech.Recognition.Grammar($gb)))
$rec.SetInputToDefaultAudioDevice()

$null = Register-ObjectEvent $rec SpeechRecognized -Action {
  Write-Host "`nHEARD: $($EventArgs.Result.Text)  confidence $($EventArgs.Result.Confidence)"
}
$null = Register-ObjectEvent $rec SpeechRecognitionRejected -Action {
  Write-Host "`nNOT CLEAR: $($EventArgs.Result.Text)  confidence $($EventArgs.Result.Confidence)"
}

$rec.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
Write-Host "`nNow say: Jarvis open notepad"
$max = 0
for ($i = 0; $i -lt 150; $i++) {
  Start-Sleep -Milliseconds 200
  if ($rec.AudioLevel -gt $max) { $max = $rec.AudioLevel }
}
$rec.RecognizeAsyncCancel()
$rec.Dispose()
Get-EventSubscriber | Unregister-Event
Write-Host "`nHighest mic level: $max (0 means no sound is reaching Windows speech)"

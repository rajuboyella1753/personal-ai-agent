# Listens on the default microphone and prints each recognised command.
Add-Type -AssemblyName System.Speech
$rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine
$choices = New-Object System.Speech.Recognition.Choices
$choices.Add([string[]]($env:VOICE_PHRASES -split '\|'))
$gb = New-Object System.Speech.Recognition.GrammarBuilder
$gb.Culture = $rec.RecognizerInfo.Culture
$gb.Append('jarvis')
$gb.Append($choices)
$rec.LoadGrammar((New-Object System.Speech.Recognition.Grammar($gb)))
$rec.SetInputToDefaultAudioDevice()
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
[Console]::Out.WriteLine('READY')
while ($true) {
  $result = $rec.Recognize()
  if ($result -and $result.Confidence -ge 0.7) {
    $voice.Speak('OK')
    [Console]::Out.WriteLine($result.Text)
  }
}

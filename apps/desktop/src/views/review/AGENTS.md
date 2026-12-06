# views/review

- `FindingsList` shows a review's findings. A round or card that recorded structured findings (`StepResult.findings`,
  `ReviewCardDetail.structured`) shows each as Blocking or Not blocking, from `finding.blocking`; one stored without
  them shows the severity word its notes gave. `ReviewRoundsList` (task drawer) and `ReviewRejection` (failed card)
  both pass the structured findings, so the card and the drawer say the same word.

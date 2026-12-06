# Choose an off-host target for production backups

- **What:** pick where hourly production dumps are copied outside this machine (for example a cloud bucket or a second machine).
- **Why you:** it needs an account or credentials only you can create. Today backups sit on the same disk as the database (audit finding A5), so losing the disk loses both. The scheduled backup (CLK-72) works without it and copies off-host once a target exists.
- **Steps:** choose a target; create the bucket or share; put its credentials only in the gitignored `.env.production` as variables the PM names in CLK-72's PR (never in chat or a ticket). Tell the PM which target you chose.
- **How we'll know it's done:** a scheduled backup run lists the new dump at the target, and a test restore of that copy into a throwaway database succeeds.

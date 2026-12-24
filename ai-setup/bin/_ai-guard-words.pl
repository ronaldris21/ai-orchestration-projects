#!/usr/bin/env perl
# _ai-guard-words.pl --judge: the text rules of ai-guard in one pass over the command on stdin. One line per answer,
# in the order ai-guard acts on them:
#   gh, sprint        the command has words that the gh gates or the sprint gate must read
#   worktree<TAB>text the bare command, one line without quotes and backslashes, for the worktree gate
#   seg<TAB>text      a piece of the command that the load-gate rule must read
#   deny<TAB>reason   the command shows a settings file, or runs `compose config`
# Nothing printed means nothing to refuse. Any exit but 0 refuses the command.
use strict; use warnings;
die "usage: _ai-guard-words.pl --judge\n" unless @ARGV == 1 && $ARGV[0] eq '--judge';
binmode STDIN; binmode STDOUT;
my $command = do { local $/; <STDIN> } // die "no command\n";
# These four only pick what the gates read, so each one matches at least what its gate does.
print "gh\n" if $command =~ /pr["']?[\s\x80-\xff]+["']?(?:ready|create|edit|merge)|markPullRequestReadyForReview/;
(my $bare = $command) =~ tr/\n"'\\/ /d;
print "worktree\t$bare\n" if index($bare, 'worktree') >= 0;
print "sprint\n" if $bare =~ m{sprint|\.ai-setup/+\.state|on[\s\x80-\xff]+[0-9]+[\s\x80-\xff]+--until}i;
/ai-setup|env|exec|vitest|node[-_]options/i and print "seg\t$_\n" for split /[;&|`\n]|\$\(|[<>]\(/, $command;

# Writing a file (redirect target) is not a leak: drop `> file` before matching. A pipeline stays whole; the commands of
# a list are judged on their own, so `rm <secret>; git log | tail` is not taken for a reader of the secret.
# Spaces outside ASCII count as spaces, as they do for grep in a UTF-8 locale.
(my $text = $command) =~ s/\xc2\xa0|\xe1\x9a\x80|\xe2\x80[\x80-\x8a\xa8\xa9\xaf]|\xe2\x81\x9f|\xe3\x80\x80/ /g;
$text =~ s/\.env\.(?:example|sample)//g;
$text =~ s/>>?[ \t\r\f\x0b]*[^\s;|&]+//g;
for my $seg (split /&&|\|\||[;\n]/, $text) {
  my $why =
    $seg =~ m{(?:^|[/\s"'=])\.env(?:\.[A-Za-z0-9_-]+)?(?:\z|[\s"';|&)])}
      && $seg =~ /(?:^|[;&|\s])(?:cat|head|tail|less|more|bat|grep|rg|awk|sed|cut|sort|strings|xxd|od|base64|diff|scp|curl|nl|open|code)(?:\s|\z)/
      ? "this command would print or copy a .env file. Load it with '. <file>' inside the command that needs it, never display it."
    # It prints the resolved project, every env_file value included.
    : $seg =~ m{(?:^|[\s/])(?:docker\s+compose|docker-compose)(?:\s.*)?\sconfig(?:\s|\z)}
      ? "'compose config' prints every env_file secret. Read the compose YAML files instead, or use 'compose ps' / 'compose ls'."
    : next;
  print "deny\tai-guard: $why\n"; last;
}
close STDOUT or die "cannot write the answer\n";

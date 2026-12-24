#!/usr/bin/env perl
# _ai-guard-words.pl: the text rules of ai-guard, and the one rule for the name of a settings file.
# --judge: the command on stdin. One line per answer, in the order ai-guard acts on them:
#   gh, sprint        the command has words that the gh gates or the sprint gate must read
#   worktree<TAB>text the bare command, one line without quotes and backslashes, for the worktree gate
#   seg<TAB>text      a piece of the command that the load-gate rule must read
#   deny<TAB>reason   the command shows or copies a settings file, or runs `compose config`
# --secret-names: paths on stdin, NUL separated; prints those that name a settings file, or link to one.
# --secret-globs: the Grep tool's globs; prints the names of the settings files they pick.
# The last line of each mode is `end`: without it ai-guard refuses, so an empty or cut script does not allow. Any exit but 0
# refuses too.
use strict; use warnings;
my $mode = @ARGV == 1 ? $ARGV[0] : '';
die "usage: _ai-guard-words.pl --judge | --secret-names | --secret-globs\n" unless $mode =~ /\A--(?:judge|secret-names|secret-globs)\z/;
binmode STDIN; binmode STDOUT;
my $input = do { local $/; <STDIN> } // die "no input\n";

# ---- The name rule. A file whose name starts with .env or ends in it, upper case included, unless the name is listed.
my %template = map { $_ => 1 } qw(.env.example .env.sample .env.template .envrc.md);
# Not a file when a command has it as a bare word: how code names its environment.
my %in_code = map { $_ => 1 } qw(process.env import.meta.env bun.env deno.env);

sub braces {
  my @done; my @todo = (shift);
  while (@todo) {
    my $w = shift @todo;
    $w =~ s/\{([a-z0-9])\.\.([a-z0-9])\}/'{' . join(',', $1 le $2 ? $1 .. $2 : reverse($2 .. $1)) . '}'/gie;
    if (length $w < 4096 && $w =~ /\A(.*?)(?<!\$)\{([^{}]*,[^{}]*)\}(.*)\z/s) {
      my ($a, $list, $z) = ($1, $2, $3);
      push @todo, map { "$a$_$z" } split /,/, $list, -1;
      return (@done, @todo, '.env') if @todo + @done > 64 && $w =~ /env/i;   # too many to tell: a secret
    } else { push @done, $w }
    last if @done > 64;
  }
  return @done;
}
# glob_hits(glob, name): as the shell matches, a leading dot only by a written dot. No backtracking across `*`.
sub glob_hits {
  my ($glob, $name, $dotted) = @_;
  return 0 if !$dotted && $name =~ /\A\./ && $glob !~ /\A\./;
  my @part = split /\*+/, $glob, -1;
  my @re;
  for (@part) {
    my $re = '';
    while (/\G(?:(\?)|\[([!^]?)(\]?[^\]]*)\]|(.))/gcs) {
      if (defined $1) { $re .= '.' }
      elsif (defined $3) { my ($not, $set) = ($2, $3); $set =~ s/([\\\[\]^])/\\$1/g; $re .= '[' . ($not ? '^' : '') . "$set]" }
      else { $re .= quotemeta $4 }
    }
    my $ok = eval { push @re, qr/$re/s; 1 };
    return 0 unless $ok;
  }
  my $first = shift @re // return 0;
  return $name =~ /\A$first\z/ ? 1 : 0 unless @re;
  my $last = pop @re;
  pos($name) = 0;
  return 0 unless $name =~ /\G$first/gc;
  for (@re) { return 0 unless $name =~ /\G.*?$_/gcs }
  return $name =~ /\G.*?$last\z/s ? 1 : 0;
}
# secret_name(word, bare): the settings-file name the word holds, or undef. A word may hold one after `:`, `=`, `@`, `,`
# or a bracket (`HEAD:x`, `-d @x`). bare: the word comes from a command, where code names are not files. grep: the word
# is a glob of the Grep tool, whose `*` takes a leading dot; that counts when it asks for `env` or ends in `.letters`.
sub secret_name {
  my ($word, $bare, $grep) = @_;
  return undef unless $word =~ /env|[*?\[\{]/i;
  for my $w (braces($word)) {
    for my $piece (split /[:=\@,()<>]+/, $w) {
      $piece =~ s/\A[-+?]+//; $piece =~ s{[/\}]+\z}{};
      my $b = lc(base($piece));
      next if $template{$b} || ($bare && $in_code{$b} && $b eq lc $piece);
      return $b if $b =~ /\A\.env/ || $b =~ /\.env\z/;
      next unless $b =~ /[*?\[]/;
      my $dotted = $grep && $b =~ /env|\.[a-z]+\z/;
      return $b if $b =~ /\.env(?:\.?[*?\[]|\z)/ || grep { glob_hits($b, $_, $dotted) }
        qw(.env .env.local .env.production .env.development .env.test .env.testing);
    }
  }
  return undef;
}

if ($mode eq '--secret-globs') {
  # Grep splits its glob at spaces and at commas outside braces; one that starts with ! leaves files out.
  for ($input =~ /((?:\{[^{}]*\}|[^\s\0,{}]|[{}])+)/g) {
    my $name = /\A!/ ? undef : secret_name($_, 0, 1);
    print "$name\n" if defined $name;
  }
  print "end\n";
  exit 0;
}
if ($mode eq '--secret-names') {
  for my $path (split /\0/, $input) {
    my ($at, $hops) = ($path, 0);
    while (-l $at && $hops++ < 16) {
      my $to = readlink $at // last;
      $to = ($at =~ m{\A(.*/)} ? $1 : '') . $to unless $to =~ m{\A/};
      $at = $to;
    }
    print "$path\n" if defined secret_name($path, 0) || ($at ne $path && defined secret_name($at, 0));
  }
  print "end\n";
  close STDOUT or die "cannot write the answer\n";
  exit 0;
}
my $command = $input;

# ---- The words the gates read.
# These four only pick what the gates read, so each one matches at least what its gate does.
print "gh\n" if $command =~ /pr["']?[\s\x80-\xff]+["']?(?:ready|create|edit|merge)|markPullRequestReadyForReview/;
(my $bare = $command) =~ tr/\n"'\\/ /d;
print "worktree\t$bare\n" if index($bare, 'worktree') >= 0;
print "sprint\n" if $bare =~ m{sprint|\.ai-setup/+\.state|on[\s\x80-\xff]+[0-9]+[\s\x80-\xff]+--until}i;
/ai-setup|env|exec|vitest|node[-_]options/i and print "seg\t$_\n" for split /[;&|`\n]|\$\(|[<>]\(/, $command;

# ---- The floor: text by line, heredoc bodies included. A rule below can only add refusals to it.
my $shown = "this command would print or copy a settings file. Load it with '. <file>' inside the command that needs it, never display it. To search for the text, escape the dot (\\.env) and name a source folder.";
# Writing a file (redirect target) is not a leak: drop `> file` before matching. A pipeline stays whole; the commands of
# a list are judged on their own, so `rm <secret>; git log | tail` is not taken for a reader of the secret.
# Spaces outside ASCII count as spaces, as they do for grep in a UTF-8 locale.
sub floor {
  (my $text = $command) =~ s/\xc2\xa0|\xe1\x9a\x80|\xe2\x80[\x80-\x8a\xa8\xa9\xaf]|\xe2\x81\x9f|\xe3\x80\x80/ /g;
  $text =~ s/\.env\.(?:example|sample|template(?![A-Za-z0-9_-]))//g;
  $text =~ s/>>?[ \t\r\f\x0b]*[^\s;|&]+//g;
  for my $seg (split /&&|\|\||[;\n]/, $text) {
    return $shown
      if $seg =~ m{(?:^|[/\s"'=])\.env(?:\.[A-Za-z0-9_-]+)?(?:\z|[\s"';|&)])}
        && $seg =~ /(?:^|[;&|\s])(?:cat|head|tail|less|more|bat|grep|rg|awk|sed|cut|sort|strings|xxd|od|base64|diff|scp|curl|nl|open|code)(?:\s|\z)/;
    # It prints the resolved project, every env_file value included.
    return "'compose config' prints every env_file secret. Read the compose YAML files instead, or use 'compose ps' / 'compose ls'."
      if $seg =~ m{(?:^|[\s/])(?:docker\s+compose|docker-compose)(?:\s.*)?\sconfig(?:\s|\z)};
  }
  return undef;
}

# ---- The words. One pass gives a list of pipelines, each a list of simple commands:
# {w => words without their quotes, in => files read by `<`, sub => the lists of $( ), backticks and <( ) in it}.
# Where it can't tell what something is, it reads it as commands: a wrong guess refuses, it does not hide.
my $nested = 0;
# What the call gives its variables, kept where it can make a settings name; @read: the names `read` fills.
my (%var, @read, $tried);
sub keep {
  my $name = shift;
  for (map { split ' ' } @_) {
    return if @{ $var{$name} // [] } >= 16;
    push @{ $var{$name} }, grep { length $_ < 512 && (/env/i || defined secret_name($_, 1)) } expand($_);
  }
}
# expand(word): the word as written, and as it reads with those values.
sub expand {
  my ($word) = @_;
  my (@out, %seen) = ($word);
  return @out if index($word, '$') < 0;
  while ($word =~ /\$(?:\{[!#]?(\w+|[\@*])[^{}]*\}|(\w+|[\@*]))/g) {
    my ($ref, $values) = ($&, $var{ $1 // $2 });
    next if !$values || $seen{$ref}++ || @out > 16;
    push @out, map { my $in = $_; map { my $v = $_; (my $w = $in) =~ s/\Q$ref\E(?!(?<=\w)\w)/$v/g; $w } @$values } @out;
  }
  die "too many variables to follow\n" if ($tried += @out - 1) > 20_000;
  return @out;
}
sub words_of { map { @{ $_->{w} || [] } } @_ }
# What a command inside `$( )` or a list hands on: not the files it only loads (`.`, `source`, `--env-file`).
sub handed_on {
  my @w = words_of($_[0]);
  my $at = command_at(\@w);
  return () if $at >= 0 && $w[$at] =~ /\A(?:\.|source)\z/;
  return (map { $w[$_] } grep { $w[$_] !~ /\A--env-file(?:=|\z)/ && !($_ && $w[ $_ - 1 ] eq '--env-file') } 0 .. $#w),
    inside($_[0]);
}
# Another command's words count only when they say `env`: a `.*` in its search pattern is not a file name.
sub inside { grep { /env/i } map { handed_on($_) } map { @$_ } map { @$_ } @{ $_[0]{sub} || [] } }
# assign(command, those before it in the pipeline): `name=`, `for`, `set --`, `read`, and what a `done` is fed.
sub assign {
  my ($cmd, @before) = @_;
  my @w = words_of($cmd);
  my @fed = (@{ $cmd->{text} || [] }, inside($cmd));
  for my $k (0 .. $#w) {
    if ($w[$k] =~ /\A(\w+)(?:\[[^\]]*\])?\+?=(.*)\z/s) { my ($name, $value) = ($1, $2); keep($name, $value, $value =~ /\$\(\)/ ? @fed : ()) }
    elsif ($w[$k] eq 'for' && ($w[ $k + 2 ] // '') eq 'in') { keep($w[ $k + 1 ], @w[ $k + 3 .. $#w ], @fed) }
    elsif ($w[$k] eq 'set' && ($w[ $k + 1 ] // '') eq '--') {
      my @args = @w[ $k + 2 .. $#w ];
      keep($_, @args) for '@', '*';
      keep($_, $args[ $_ - 1 ]) for 1 .. @args;
    } elsif ($w[$k] =~ /\A(?:read|mapfile|readarray)\z/) {
      for (grep { /\A[A-Za-z_]\w*\z/ } @w[ $k + 1 .. $#w ]) {
        next if @read >= 32;
        push @read, $_; keep($_, grep(/env/i, words_of(@before)), @fed);
      }
    }
  }
  if (($w[0] // '') eq 'done') { keep($_, @fed) for @read }
}

# split_script(\text, closer): from pos of the text to the `)` that closes it, or with closer '' to the end.
sub split_script {
  my ($s, $closer) = @_;
  die "nested too deeply\n" if ++$nested > 60;
  my (@script, @pipe, @docs, $word, $to, $heredoc);
  my ($cmd, $open, $case) = ({}, 0, 0);
  my $add = sub { $word = ($word // '') . $_[0] };
  my $end_word = sub {
    return unless defined $word;
    if ($heredoc) { push @docs, { end => $word, cmd => $cmd, %$heredoc }; $heredoc = undef }
    elsif (!defined $to) {
      # The `)` of a `case` pattern doesn't close a substitution.
      if ($word eq 'case' && (!$cmd->{w} || $cmd->{w}[-1] =~ /\A(?:do|then|else)\z/)) { $case++ }
      elsif ($word eq 'esac' && $case) { $case-- }
      push @{ $cmd->{w} }, $word;
    }
    elsif ($to ne 'out') { push @{ $cmd->{$to} }, $word }
    ($word, $to) = (undef, undef);
  };
  my $end_cmd = sub { $end_word->(); if (%$cmd) { assign($cmd, @pipe); push @pipe, $cmd } $cmd = {}; $to = undef };
  my $end_pipe = sub { $end_cmd->(); push @script, [@pipe] if @pipe; @pipe = () };
  my $inner = sub { push @{ $cmd->{sub} }, split_script($s, ')') };
  my $tick = sub {   # after the opening backtick
    $$s =~ /\G((?:[^`\\]|\\.)*)`?/gcs;
    (my $in = $1) =~ s/\\([`\\\$])/$1/g;
    pos($in) = 0; push @{ $cmd->{sub} }, split_script(\$in, '');
  };
  while ((pos($$s) // 0) < length $$s) {
    if ($$s =~ /\G[ \t\r]+/gc) { $end_word->() }
    elsif ($$s =~ /\G\\\n/gc) { }
    elsif (!defined $word && $$s =~ /\G#[^\n]*/gc) { }
    elsif ($$s =~ /\G\n/gc) {
      $end_word->();
      # Skip the bodies of the heredocs that this line opened. A body without its end line is read as commands.
      for my $doc (@docs) {
        my $start = pos($$s) // 0;
        my $tabs = $doc->{tabs} ? qr/\t*/ : qr//;
        my $after = $closer eq ')' ? qr/(?=\)|$)/m : qr/$/m;
        unless ($$s =~ /^$tabs\Q$doc->{end}\E$after/mg) { pos($$s) = $start; last }
        my $body = substr $$s, $start, $-[0] - $start;
        $$s =~ /\G\n/gc;
        next if $doc->{quoted};
        # An unquoted heredoc runs its substitutions.
        while ($body =~ /(?<!\\)(\$\(|`)/g) {
          if ($1 eq '`') { $body =~ /\G([^`]*)`?/gc; my $in = $1; pos($in) = 0; push @{ $doc->{cmd}{sub} }, split_script(\$in, '') }
          else { push @{ $doc->{cmd}{sub} }, split_script(\$body, ')') }
        }
      }
      @docs = ();
      $end_pipe->();
    }
    elsif ($$s =~ /\G(?:&&|\|\||;;&|;;|;&|;)/gc) { $end_pipe->() }
    elsif ($$s =~ /\G\|&?/gc) { $end_cmd->() }
    elsif ($$s =~ /\G<<<[ \t]*/gc) { $end_word->(); $to = 'text' }
    elsif ($$s =~ /\G<<(-?)[ \t]*/gc) {
      my $tabs = $1; $end_word->();
      $heredoc = { tabs => $tabs, quoted => ($$s =~ /\G(?=[^ \t\n;&|()<>]*["'\\])/ ? 1 : 0) };
    }
    elsif ($$s =~ /\G([<>])\(/gc) { my $way = $1; $inner->(); $add->("$way()") }
    elsif ($$s =~ /\G(<>|<&|&>>|&>|>>|>&|>\||<|>)/gc) {
      my $op = $1;
      $word = undef if defined $word && $word =~ /\A\d+\z/;
      $end_word->();
      $to = $op eq '<' || $op eq '<>' ? 'in' : 'out';
    }
    elsif ($$s =~ /\G&/gc) { $end_pipe->() }
    # `name=(a b)`: the list is read like a substitution, so its words are what the name is given.
    elsif (defined $word && $word =~ /\A\w+\+?=\z/ && $$s =~ /\G\(/gc) { $inner->(); $add->('$()') }
    elsif ($$s =~ /\G\(/gc) { $end_cmd->(); $open++ }
    elsif ($$s =~ /\G\)/gc) { $end_word->(); last if $closer eq ')' && !$open && !$case; $open-- if $open; $end_cmd->() }
    elsif ($$s =~ /\G\$\(/gc) { $inner->(); $add->('$()') }
    elsif ($$s =~ /\G`/gc) { $tick->(); $add->('$()') }
    elsif ($$s =~ /\G\$'((?:[^'\\]|\\.)*)'?/gcs) { (my $in = $1) =~ s/\\(?:x([0-9A-Fa-f]{1,2})|([0-7]{1,3})|(.))/defined $1 ? chr hex $1 : defined $2 ? chr oct $2 : $3/ges; $add->($in) }
    elsif ($$s =~ /\G'([^']*)'?/gc) { $add->($1) }
    elsif ($$s =~ /\G\$?"/gc) {
      $add->('');
      while ((pos($$s) // 0) < length $$s) {
        if ($$s =~ /\G"/gc) { last }
        elsif ($$s =~ /\G\\\n/gc) { }
        elsif ($$s =~ /\G\\([\$`"\\])/gc) { $add->($1) }
        elsif ($$s =~ /\G\$\(/gc) { $inner->(); $add->('$()') }
        elsif ($$s =~ /\G`/gc) { $tick->(); $add->('$()') }
        else { $$s =~ /\G([^"\\\$`]+|.)/gcs; $add->($1) }
      }
    }
    elsif ($$s =~ /\G\\(.)/gcs) { $add->($1) }
    else { $$s =~ /\G([^ \t\r\n;&|()<>'"`\$\\]+|.)/gcs; $add->($1) }
  }
  $end_pipe->();
  $nested--;
  return \@script;
}

# ---- Which files the words name.
my %reader = map { $_ => 1 } qw(cat head tail less more bat grep egrep fgrep rg awk gawk sed cut sort strings xxd od base64 diff scp
  curl nl open code tac cp mv ln rsync tar zip gzip jq yq dd paste split fold rev uniq tr hexdump vim vi nano wget sftp install);
my %git_reader = map { $_ => 1 } qw(show diff add cat-file grep blame archive);
my %copier = map { $_ => 1 } qw(cp mv ln rsync install);
my $wrapper = qr/\A(?:sudo|env|time|nohup|command|exec|builtin|nice|timeout|stdbuf|setsid|caffeinate|xargs|then|do|else|elif|if|while|until|!|\{)\z/;
sub base { $_[0] =~ m{([^/]*)\z} ? $1 : $_[0] }
# command_at(words): the index of the command word, past assignments, wrappers and their options.
sub command_at {
  my ($w) = @_;
  my $wrapped = 0;
  for my $i (0 .. $#$w) {
    my $x = $w->[$i];
    next if $x =~ /\A[A-Za-z_]\w*\+?=/;
    if (base($x) =~ $wrapper) { $wrapped = 1; next }
    next if $wrapped && $x =~ /\A(?:-.*|[0-9.]+[smhd]?|\{\})\z/s;
    return $i;
  }
  return -1;
}
# Tools whose first operand is a search pattern or a program, not a file, and the options that take the next word.
my %tool = (grep => 'grep', egrep => 'grep', fgrep => 'grep', rg => 'rg', sed => 'sed', awk => 'awk', gawk => 'awk', jq => 'jq', yq => 'jq');
my %valued = (
  grep => qr/\A-[A-Za-z]*[ABCmdD]\z/,
  rg => qr/\A(?:-[A-Za-z]*[ABCmgtTjMErd]|--(?:glob|iglob|type|type-not|context|max-count|max-depth|replace|sort|color))\z/,
  sed => qr/\A-[nErsz]*l\z/, awk => qr/\A-[Fv]\z/, jq => qr/\A(?:--indent|-L)\z/,
);
# The options that give the pattern or program elsewhere: then every word is judged.
my %elsewhere = (
  grep => qr/\A(?:-[A-Za-z]*[ef]|--(?:regexp|file)(?:=|\z))/, rg => qr/\A(?:-[A-Za-z]*[ef]|--(?:regexp|file)(?:=|\z))/,
  sed => qr/\A(?:-[nErsz]*[ef]|--(?:expression|file)(?:=|\z))/, awk => qr/\A-f/, jq => qr/\A(?:-f\z|--from-file)/,
);
sub skip_text {
  my ($w, $i, $tool, $skip) = @_;
  my @after = @$w[ $i + 1 .. $#$w ];
  # Edited in place, nothing is printed.
  if ($tool eq 'sed' && grep { /\A-[nErsz]*i|\A--in-place/ } @after) { $skip->{$_} = 1 for $i + 1 .. $#$w; return }
  return if grep { $_ =~ $elsewhere{$tool} } @after;
  for (my $k = $i + 1; $k <= $#$w; $k++) {
    my $x = $w->[$k];
    if ($x eq '--') { $skip->{ $k + 1 } = 1; last }
    if ($tool eq 'jq' && $x =~ /\A--(?:arg|argjson)\z/) { @$skip{ $k + 1, $k + 2 } = (1, 1); $k += 2 }
    elsif ($x =~ $valued{$tool}) { $k++ }
    elsif ($x !~ /\A-./s && !($tool eq 'jq' && $x =~ /\A(?:e|ea|eval|eval-all)\z/)) { $skip->{$k} = 1; last }
  }
}
# names(words, all): the first settings file the words of one command name, and whether the command copies it.
# Without `all`, only a command that reads files is looked at.
sub names {
  my ($w, $all) = @_;
  my $at = command_at($w);
  my $first = $at < 0 ? '' : base($w->[$at]);
  # gh's words are text, apart from a file it uploads or reads.
  my $sends = $first eq 'gh' && "@$w" =~ /(?:gist create|release upload) /;
  return () if !$all && $first =~ /\A(?:echo|printf)\z/;
  if (!$all && $first eq 'gh' && !$sends) {
    for my $i (0 .. $#$w) {
      my $file = $w->[$i] =~ /\A(?:-F|--(?:body|notes)-file=)(.+)\z/s ? $1
        : $w->[$i] =~ /\A(?:-F|--(?:body|notes)-file)\z/ ? $w->[ $i + 1 ] : undef;
      for (defined $file ? expand($file) : ()) { my $n = secret_name($_, 1); return ($n) if defined $n }
    }
    return ();
  }
  my (%skip, $reads, $git);
  for (@$w) {
    my $x = base($_);
    $git = 1 if $x eq 'git';
    $reads = 1 if $reader{$x} || ($git && $git_reader{$x});
  }
  return () unless $reads || $all || $sends;
  my $tools = 0;
  for my $i (0 .. $#$w) {
    my $x = $w->[$i];
    # Words that leave files out, or only load one.
    if ($x =~ /\A--(?:env-file|exclude|exclude-dir|ignore|ignore-glob)(=|\z)/) { $skip{$i} = 1; $skip{ $i + 1 } = 1 if $1 eq '' }
    elsif ($x =~ /\A!/ || ($git && $x =~ /\A:(?:[!^]|\([^)]*exclude)/)) { $skip{$i} = 1 }
    elsif ($first eq 'zip' && $x =~ /\A(?:-x|--exclude)\z/) { for ($i + 1 .. $#$w) { last if $w->[$_] =~ /\A-/; $skip{$_} = 1 } }
    elsif ($git && $x =~ /\A(?:-[a-zA-Z]*m|--message)\z/) { $skip{ $i + 1 } = 1 }
    elsif ($git && $x =~ /\A(?:-m|--message=)./s) { $skip{$i} = 1 }
    my $tool = $tool{ base($x) } // next;
    # A pattern or a program is only that after the command word, `-exec` or `git`. Each look scans the rest, so 8 at most.
    next unless $i == $at || ($i && $w->[ $i - 1 ] =~ /\A-(?:exec|execdir|ok)\z/) || ($git && $tool eq 'grep');
    skip_text($w, $i, $tool, \%skip) if $tools++ < 8;
  }
  # Only the sources of a copy count, and `tee` and `dd of=` write.
  # A target folder (`-t`, alone or in a bundle; rsync's `-t` is about times) makes every operand a source.
  if ($copier{$first} && ($first eq 'rsync' || !grep { /\A(?:-[A-Za-z]*t|--target-directory)/ } @$w)) {
    my @operands = grep { $w->[$_] !~ /\A-./s && !$skip{$_} } $at + 1 .. $#$w;
    $skip{ $operands[-1] } = 1 if @operands > 1;
  } elsif ($first eq 'tee') { $skip{$_} = 1 for $at + 1 .. $#$w }
  elsif ($first eq 'dd') { $skip{$_} = 1 for grep { $w->[$_] =~ /\Aof=/ } 0 .. $#$w }
  for my $i (0 .. $#$w) {
    my $x = $w->[$i];
    # `r file` in a sed program reads a file, whatever else is skipped.
    if ($first eq 'sed' && $x =~ /(?:\A|[;{}\n0-9\$\/])[ \t]*[rR][ \t]+([^\n;}]+)/) { my $n = secret_name($1, 1); return ($n) if defined $n }
    next if $skip{$i};
    $x = substr($x, 2) if $x =~ /\A-[A-Za-z0-9]./s;   # a value written on its short option
    next if $x =~ /\A--[^=]*\z/;
    for (expand($x)) { my $name = secret_name($_, 1); return ($name, $copier{$first}) if defined $name }
  }
  return ();
}
# judge(list of pipelines): the first name that gets a refusal, and whether it is a copy.
sub judge {
  my ($script) = @_;
  for my $pipe (@$script) {
    my $seen = 0;
    for my $i (0 .. $#$pipe) {
      my $cmd = $pipe->[$i];
      my $w = $cmd->{w} || [];
      my @found = names($w, 0);
      return @found if @found;
      for (map { expand($_) } @{ $cmd->{in} || [] }) { my $n = secret_name($_, 0); return ($n) if defined $n }
      # `| xargs cat`: the words before are file names. Each command is looked at once.
      if ((grep { base($_) eq 'xargs' } @$w) && grep { $reader{ base($_) } } @$w) {
        for ($seen .. $i - 1) { @found = names($pipe->[$_]{w} || [], 1); return @found if @found }
        $seen = $i;
      }
      # Under a command that reads files, what a substitution names counts too.
      my $at = command_at($w);
      my $head = $at < 0 ? '' : base($w->[$at]);
      my $reads = $head eq 'git' ? grep { $git_reader{$_} } @$w : $head !~ /\A(?:echo|printf|gh)\z/ && grep { $reader{ base($_) } } @$w;
      for my $sub (@{ $cmd->{sub} || [] }) {
        @found = judge($sub);
        return @found if @found;
        next unless $reads;
        for (map { @$_ } @$sub) { @found = names($_->{w} || [], 1); return @found if @found }
      }
    }
  }
  return ();
}

my $why = floor();
if (!defined $why) {
  my $text = $command;
  pos($text) = 0;
  my ($name, $copy) = judge(split_script(\$text, ''));
  if (defined $name) {
    (my $shortened = substr($name, 0, 80)) =~ s/[\x00-\x1f]/ /g;
    $why = $copy ? "agents don't copy settings files ($shortened). The owner runs this line in their own terminal." : "$shown Named: $shortened";
  }
}
print "deny\tai-guard: $why\n" if defined $why;
print "end\n";
close STDOUT or die "cannot write the answer\n";

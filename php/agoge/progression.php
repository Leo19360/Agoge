<?php
/* ============================================
   AGOGE - Progression par exercice
   Calculs purs, sans base de données : dernière séance, records, charge conseillée.
   ============================================ */
declare(strict_types=1);

function without_accents(string $text): string
{
    return preg_replace('/[\x{300}-\x{36f}]/u', '', Normalizer::normalize($text, Normalizer::FORM_D) ?: $text);
}

// Même exercice malgré la casse, les accents ou les espaces
function exercise_key(?string $name): string
{
    return trim(preg_replace('/[\s\x{FEFF}]+/u', ' ', mb_strtolower(without_accents((string) $name))));
}

const LOWER_BODY = ['Quadriceps', 'Ischio-jambiers', 'Fessiers', 'Mollets'];

// "8-10" → [8, 10], "12" → [12, 12], "max" → null
function parse_target(mixed $target): ?array
{
    preg_match_all('/[0-9]+/', text($target), $found);
    $numbers = array_slice(array_values(array_filter(array_map('intval', $found[0]), fn($n) => $n > 0)), 0, 2);
    return $numbers ? [min($numbers), max($numbers)] : null;
}

// Maximum estimé sur une répétition (formule d'Epley), peu fiable au-delà de 12 répétitions
function estimate_max(int|float $weight, int|float $reps): int|float|null
{
    if ($weight <= 0 || $reps <= 0 || $reps > 12) return null;
    return $reps == 1 ? $weight : js_round($weight * (1 + $reps / 30) * 10) / 10;
}

// La série la plus lourde, puis celle qui a le plus de répétitions
function better_set(array $a, ?array $b): bool
{
    return !$b || $a['weight'] > $b['weight'] || ($a['weight'] == $b['weight'] && $a['reps'] > $b['reps']);
}

// Double progression : on monte en répétitions jusqu'au haut de la fourchette, puis en charge.
function suggest(array $sets, ?string $muscle): ?array
{
    $done = array_filter($sets, fn($set) => $set['done']);
    $weight = max(0, ...array_column($done, 'weight'));
    if (!$weight) return null;
    $top = true;
    foreach ($done as $set) {
        if ($set['weight'] != $weight) continue;
        $target = parse_target($set['target_reps']);
        if (!$target) return null;
        if ($set['reps'] < $target[1]) $top = false;
    }
    if (!$top || count($done) !== count($sets)) return ['action' => 'keep', 'weight' => $weight];
    return ['action' => 'up', 'weight' => $weight + ($weight < 20 ? 1 : (in_array($muscle, LOWER_BODY, true) ? 5 : 2.5))];
}

// rows : séries des séances terminées, avec date, session_id, name, muscle_group
function summarize_progress(array $rows): array
{
    $exercises = [];
    foreach ($rows as $row) {
        $key = exercise_key($row['name']);
        $exercises["k$key"] ??= ['key' => $key, 'name' => $row['name'], 'muscle_group' => $row['muscle_group'], 'sessions' => []];
        $exercises["k$key"]['sessions'][$row['session_id']] ??= ['id' => $row['session_id'], 'date' => $row['date'], 'sets' => []];
        $exercises["k$key"]['sessions'][$row['session_id']]['sets'][] = [
            'weight' => $row['weight'] ?? 0, 'reps' => $row['reps'] ?? 0, 'target_reps' => $row['target_reps'], 'done' => $row['reps'] > 0,
        ];
    }

    $result = [];
    foreach ($exercises as $exercise) {
        $best = $bestMax = $last = null;
        $history = [];
        usort($exercise['sessions'], fn($a, $b) => strcmp($a['date'], $b['date']) ?: $a['id'] <=> $b['id']);
        foreach ($exercise['sessions'] as $session) {
            $done = array_values(array_filter($session['sets'], fn($set) => $set['done']));
            if (!$done) continue;
            $top = null;
            foreach ($done as $set) if (better_set($set, $top)) $top = $set;
            $max = max(0, ...array_map(fn($set) => estimate_max($set['weight'], $set['reps']) ?? 0, $done)) ?: null;
            if (better_set($top, $best)) $best = ['weight' => $top['weight'], 'reps' => $top['reps'], 'date' => $session['date']];
            if ($max && (!$bestMax || $max > $bestMax['value'])) $bestMax = ['value' => $max, 'date' => $session['date']];
            $history[] = [
                'date' => $session['date'],
                'session_id' => $session['id'],
                'weight' => $top['weight'],
                'reps' => $top['reps'],
                'estimated_max' => $max,
                'volume' => js_round(array_sum(array_map(fn($set) => $set['weight'] * $set['reps'], $done))),
                'sets' => array_map(fn($set) => ['weight' => $set['weight'], 'reps' => $set['reps']], $done),
            ];
            $last = $session['sets'];
        }
        if (!$history) continue;
        $latest = end($history);
        $result[] = [
            'key' => $exercise['key'],
            'name' => $exercise['name'],
            'muscle_group' => $exercise['muscle_group'],
            'count' => count($history),
            'last' => ['date' => $latest['date'], 'sets' => $latest['sets']],
            'best' => $best,
            'best_max' => $bestMax,
            'suggestion' => suggest($last, $exercise['muscle_group']),
            'history' => $history,
        ];
    }
    return $result;
}

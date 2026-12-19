#!/usr/bin/env bash
set -euo pipefail

source_dir=$1
destination=$2
mkdir -p "$destination"
for file in index.html styles.css manifest.webmanifest sw.js session.js store.js ui.js; do
  cp "$source_dir/experiments/sync-pilot/$file" "$destination/$file"
done
cp "$source_dir/domain/project-model.js" "$destination/project-model.js"
cp "$source_dir/domain/project-tags.js" "$destination/project-tags.js"
cp "$source_dir/application/pin-operations.js" "$destination/pin-operations.js"
cp "$source_dir/domain/project-change-journal.js" "$destination/project-change-journal.js"
cp "$source_dir/application/project-transfer.js" "$destination/project-transfer.js"
cp "$source_dir/application/sync-pilot-gpx.js" "$destination/sync-pilot-gpx.js"
cp "$source_dir/adapters/sync/supabase-pilot.js" "$destination/supabase-pilot.js"
cp "$source_dir/assets/pwa-icon-192.png" "$destination/icon.png"

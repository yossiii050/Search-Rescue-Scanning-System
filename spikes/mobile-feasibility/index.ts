import { registerRootComponent } from 'expo';

// Register the TaskManager background location task at module load time,
// before mounting React, so headless background wakes can store samples.
import './src/location-task.ts';

import App from './App.tsx';

registerRootComponent(App);

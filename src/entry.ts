// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 CCTVplanner.io. Part of the free CAD tools at
// cctvplanner.io/tools.
import './style.css';
import { wireLanguagePicker } from './ui';

wireLanguagePicker();
if (document.body.dataset.kind === 'measure') void import('./pdf/measure').then((m) => m.initMeasure());
else void import('./main');

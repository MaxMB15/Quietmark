// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.notes

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import dev.quietmark.compose.QuietmarkEditor

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme {
                Surface(Modifier.fillMaxSize()) { Note() }
            }
        }
    }
}

private const val START = """# Shopping

- [ ] milk
- [x] **eggs**

Type `- [ ] ` for another task, or [read about Quietmark](https://github.com/MaxMB15/Quietmark).
"""

/** One note in Quietmark's editor, and a button that shows the Markdown it holds. */
@Composable
private fun Note() {
    var markdown by rememberSaveable { mutableStateOf(START) }
    var showsMarkdown by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.safeDrawingPadding().padding(16.dp)) {
        Button(onClick = { showsMarkdown = !showsMarkdown }) {
            Text(stringResource(if (showsMarkdown) R.string.show_note else R.string.show_markdown))
        }
        if (showsMarkdown) {
            SelectionContainer(Modifier.verticalScroll(rememberScrollState())) {
                Text(markdown, Modifier.fillMaxWidth().padding(top = 16.dp), fontFamily = FontFamily.Monospace)
            }
        } else {
            QuietmarkEditor(
                value = markdown,
                onValueChange = { markdown = it },
                modifier = Modifier.fillMaxSize(),
                placeholder = stringResource(R.string.placeholder),
            )
        }
    }
}

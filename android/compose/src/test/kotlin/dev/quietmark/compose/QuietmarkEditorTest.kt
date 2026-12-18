// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.compose

import android.view.inputmethod.EditorInfo
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import dev.quietmark.QuietmarkEditText
import dev.quietmark.QuietmarkPalette
import dev.quietmark.QuietmarkTheme
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.TextRange
import dev.quietmark.ffi.messageOptions
import dev.quietmark.ffi.noteOptions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * QuietmarkEditor in a composition: the app's value reaches the view,
 * typing comes back through onValueChange without coming back into the
 * view, and the other parameters are set only when they change.
 */
@RunWith(QuietmarkTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h800dp-xhdpi")
class QuietmarkEditorTest {
    @get:Rule
    val compose = createComposeRule()

    private lateinit var editor: QuietmarkEditText

    /** Types [text] at [at], or at the end, a character at a time, as a keyboard does. */
    private fun type(text: String, at: Int? = null) {
        compose.runOnIdle {
            editor.requestFocus()
            editor.setSelection(at ?: editor.length())
            val connection = editor.onCreateInputConnection(EditorInfo())!!
            for (char in text) connection.commitText(char.toString(), 1)
        }
        compose.waitForIdle()
    }

    private fun undo() {
        compose.runOnIdle { editor.onTextContextMenuItem(android.R.id.undo) }
        compose.waitForIdle()
    }

    private fun mark(id: String, from: Int, to: Int) = Mark(id, TextRange(from.toUInt(), to.toUInt()), "file")

    @Test
    fun typingReachesTheAppAndStaysInTheView() {
        var text by mutableStateOf("# Groceries\n")
        val heard = ArrayList<String>()
        compose.setContent {
            QuietmarkEditor(
                value = text,
                onValueChange = {
                    heard.add(it)
                    text = it
                },
                onEditorCreated = { editor = it },
            )
        }
        compose.runOnIdle { assertEquals("# Groceries\n", editor.markdown) }

        type("Milk")
        compose.runOnIdle {
            assertEquals("# Groceries\nMilk", text)
            assertEquals(listOf("# Groceries\nM", "# Groceries\nMi", "# Groceries\nMil", "# Groceries\nMilk"), heard)
            assertEquals(text, editor.markdown)
            // The caret stayed where the typing left it.
            assertEquals(text.length, editor.selectionStart)
        }

        // Undo still holds the typing, so the value didn't go back into
        // the view as a new text.
        undo()
        compose.runOnIdle {
            assertTrue(editor.markdown.length < "# Groceries\nMilk".length)
            assertEquals(editor.markdown, text)
        }
    }

    @Test
    fun aNewValueReplacesTheTextAndTellsNothing() {
        var text by mutableStateOf("One")
        val heard = ArrayList<String>()
        compose.setContent {
            QuietmarkEditor(
                value = text,
                onValueChange = { heard.add(it) },
                onEditorCreated = { editor = it },
            )
        }
        compose.runOnIdle { text = "**Two**" }
        compose.runOnIdle {
            assertEquals("**Two**", editor.markdown)
            assertEquals(emptyList<String>(), heard)
        }
    }

    @Test
    fun aValueBehindTheTypingLeavesTheTextAlone() {
        var text by mutableStateOf("")
        val heard = ArrayList<String>()
        compose.setContent {
            // The app's state catches up later, as one fed by a flow can.
            QuietmarkEditor(
                value = text,
                onValueChange = { heard.add(it) },
                onEditorCreated = { editor = it },
            )
        }
        type("ab")
        assertEquals(listOf("a", "ab"), heard)

        compose.runOnIdle { text = "a" }
        compose.runOnIdle { assertEquals("ab", editor.markdown) }
        compose.runOnIdle { text = "ab" }
        compose.runOnIdle { assertEquals("ab", editor.markdown) }

        // Once the app has caught up, a value it sets goes in, even one
        // the view reported before.
        compose.runOnIdle { text = "a" }
        compose.runOnIdle { assertEquals("a", editor.markdown) }
    }

    @Test
    fun aTaskAScreenReaderTicksReachesTheApp() {
        var text by mutableStateOf("- [ ] milk\n")
        compose.setContent {
            QuietmarkEditor(value = text, onValueChange = { text = it }, onEditorCreated = { editor = it })
        }
        compose.runOnIdle {
            val tick = editor.createAccessibilityNodeInfo().actionList.single { it.label == "Mark as done: milk" }
            assertTrue(editor.performAccessibilityAction(tick.id, null))
        }
        compose.runOnIdle { assertEquals("- [x] milk\n", text) }
    }

    @Test
    fun settingsReachTheViewOnlyWhenTheyChange() {
        var text by mutableStateOf("Hello")
        var readOnly by mutableStateOf(true)
        var placeholder by mutableStateOf("Write something")
        val accent = 0xFF5B3FD9.toInt()
        compose.setContent {
            QuietmarkEditor(
                value = text,
                onValueChange = { text = it },
                // A new but equal Options and theme on every composition.
                options = messageOptions(),
                readOnly = readOnly,
                placeholder = placeholder,
                theme = QuietmarkTheme(light = QuietmarkPalette.LIGHT.copy(accent = accent)),
                onEditorCreated = { editor = it },
            )
        }
        compose.runOnIdle {
            assertEquals(messageOptions(), editor.options)
            assertFalse(editor.isEditable)
            assertEquals("Write something", editor.placeholder)
            assertEquals(accent, editor.theme.light.accent)
        }

        compose.runOnIdle { readOnly = false }
        compose.runOnIdle { assertTrue(editor.isEditable) }
        type("!")
        compose.runOnIdle { assertEquals("Hello!", text) }

        // Options or a theme set again would restyle the whole text and
        // clear undo; equal ones aren't set.
        compose.runOnIdle { placeholder = "Something else" }
        compose.runOnIdle { assertEquals("Something else", editor.placeholder) }
        undo()
        compose.runOnIdle { assertEquals("Hello", text) }
    }

    @Test
    fun optionsThatChangeReachTheView() {
        var options by mutableStateOf(noteOptions())
        compose.setContent {
            QuietmarkEditor(
                value = "- item",
                onValueChange = {},
                options = options,
                onEditorCreated = { editor = it },
            )
        }
        compose.runOnIdle { assertTrue(editor.options.bullets) }
        compose.runOnIdle { options = messageOptions() }
        compose.runOnIdle { assertEquals(messageOptions(), editor.options) }
    }

    @Test
    fun marksTravelWithTheValue() {
        var value by mutableStateOf(QuietmarkValue("Ask @main.rs now", listOf(mark("f", 4, 12))))
        compose.setContent {
            QuietmarkEditor(
                value = value,
                onValueChange = { value = it },
                onEditorCreated = { editor = it },
            )
        }
        compose.runOnIdle { assertEquals(listOf(mark("f", 4, 12)), editor.marks) }

        // Typing before the mark moves it, and the app hears where to.
        type("So ", at = 0)
        compose.runOnIdle {
            assertEquals(QuietmarkValue("So Ask @main.rs now", listOf(mark("f", 7, 15))), value)
            assertEquals(value.marks, editor.marks)
        }

        // New marks for the same text replace the view's and keep undo.
        compose.runOnIdle { value = value.copy(marks = emptyList()) }
        compose.runOnIdle {
            assertEquals(emptyList<Mark>(), editor.marks)
            assertEquals("So Ask @main.rs now", editor.markdown)
        }
        undo()
        compose.runOnIdle { assertEquals("Ask @main.rs now", value.markdown) }
    }
}

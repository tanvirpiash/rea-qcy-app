package com.local.qcynative

/**
 * Removes emoji and characters no font on the watch can draw, by code point so that emoji outside
 * the BMP are seen at all. A joiner goes only with the emoji it joins: Bengali and other scripts
 * need U+200D inside words. Text that is nothing but emoji is kept as it is: a reply of a single
 * thumbs up is still a message, and an empty field would drop it.
 */
internal fun filterEmoji(value: String): String {
  val kept = StringBuilder(value.length)
  var afterEmoji = false
  var index = 0
  while (index < value.length) {
    val codePoint = value.codePointAt(index)
    index += Character.charCount(codePoint)
    if (isEmoji(codePoint) || (afterEmoji && codePoint == ZERO_WIDTH_JOINER)) {
      afterEmoji = true
    } else {
      afterEmoji = false
      kept.appendCodePoint(codePoint)
    }
  }
  return if (kept.length == 0) value else kept.toString()
}

private const val ZERO_WIDTH_JOINER = 0x200D

private fun isEmoji(codePoint: Int): Boolean =
  codePoint in 0x23E9..0x23FA ||
    codePoint in 0x2600..0x27BF ||
    codePoint == 0x2B50 ||
    codePoint == 0x2B55 ||
    codePoint in 0xE000..0xF8FF ||
    codePoint in 0xFE00..0xFE0F ||
    codePoint in 0xFFF0..0xFFFF ||
    codePoint in 0x1F000..0x1FAFF ||
    codePoint in 0xE0000..0xE007F

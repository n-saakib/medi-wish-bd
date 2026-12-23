# tests/ProductImage.test.tsx

Tests the public image renderer at its UI boundary: intrinsic dimensions and accessible alt metadata, unsafe source refusal and labelled fallback after an optimizer error.

The refusal test also mounts `image: null`: both show the named `role="img"` placeholder and no `img`.

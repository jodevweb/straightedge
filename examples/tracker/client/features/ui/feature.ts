import { defineFeature } from "straightedge";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorPanel,
  IconButton,
  InlineSelect,
  PageHeader,
  PriorityBadge,
  SelectField,
  Spinner,
  StatusBadge,
  TextAreaField,
  TextField,
} from "./components.tsx";

/** The Tracker's look: buttons, cards, avatars, badges, dialogs, form fields. Knows no other feature. */
export const ui = defineFeature({
  name: "ui",
  components: [
    Avatar, Badge, Button, Card, Dialog, EmptyState, ErrorPanel, IconButton,
    InlineSelect, PageHeader, PriorityBadge, SelectField, Spinner, StatusBadge, TextAreaField, TextField,
  ],
  exports: {
    Avatar, Badge, Button, Card, Dialog, EmptyState, ErrorPanel, IconButton,
    InlineSelect, PageHeader, PriorityBadge, SelectField, Spinner, StatusBadge, TextAreaField, TextField,
  },
});
